#!/usr/bin/env python3
"""Drive a Samsung Tizen TV from a computer on the same network. Standard library only.

There is no ADB/shell on retail Tizen, so nothing can be disabled from outside. What does work is
the TV's own remote-control socket (port 8002) and its app-launch endpoint (port 8001): this tool
uses them to walk the privacy menus by key presses, record that walk once as a macro, and replay it
after a firmware update or factory reset.

  python3 scripts/tv.py info   192.168.1.50
  python3 scripts/tv.py pair   192.168.1.50                 # press Allow on the TV once
  python3 scripts/tv.py keys   192.168.1.50 KEY_HOME KEY_DOWN
  python3 scripts/tv.py remote 192.168.1.50 --record macros/privacy-mytv.txt
  python3 scripts/tv.py play   192.168.1.50 macros/privacy-mytv.txt [--auto]
  python3 scripts/tv.py apps   192.168.1.50
  python3 scripts/tv.py launch 192.168.1.50 3201907018807   # appId from `apps`
  python3 scripts/tv.py selftest

The pairing token goes to the macOS Keychain (service tizen-privacy-kit-token, account = TV IP);
on other systems to ~/.config/tizen-privacy-kit/tokens.json (mode 600). It is never printed.
"""
import argparse, base64, io, json, os, re, socket, ssl, struct, subprocess, sys, time, urllib.parse, urllib.request

NAME = 'TizenPrivacyKit'
SERVICE = 'tizen-privacy-kit-token'
TOKEN_FILE = os.path.expanduser('~/.config/tizen-privacy-kit/tokens.json')
INFO_FIELDS = ['modelName', 'model', 'OS', 'firmwareVersion', 'developerMode', 'TokenAuthSupport', 'PowerState',
               'networkType', 'resolution', 'VoiceSupport']  # no MACs, DUID, IP or TV name: safe to paste in an issue


# ---- token storage ----

def token_get(host):
    if sys.platform == 'darwin':
        r = subprocess.run(['security', 'find-generic-password', '-s', SERVICE, '-a', host, '-w'], capture_output=True, text=True)
        return r.stdout.strip() or None
    try:
        with open(TOKEN_FILE) as f:
            return json.load(f).get(host)
    except (OSError, ValueError):
        return None


def token_set(host, token):
    if sys.platform == 'darwin':
        subprocess.run(['security', 'add-generic-password', '-U', '-s', SERVICE, '-a', host, '-w', token], check=True, capture_output=True)
        return
    try:
        with open(TOKEN_FILE) as f:
            tokens = json.load(f)
    except (OSError, ValueError):
        tokens = {}
    tokens[host] = token
    os.makedirs(os.path.dirname(TOKEN_FILE), exist_ok=True)
    fd = os.open(TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(tokens, f)


# ---- minimal websocket client (RFC 6455, client side) ----

def frame(payload, opcode=1):
    """One masked, final client frame."""
    n = len(payload)
    head = bytes([0x80 | opcode])
    if n < 126:
        head += bytes([0x80 | n])
    elif n < 65536:
        head += bytes([0x80 | 126]) + struct.pack('!H', n)
    else:
        head += bytes([0x80 | 127]) + struct.pack('!Q', n)
    mask = os.urandom(4)
    return head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload))


def read_frame(rf):
    """-> (fin, opcode, payload). Handles extended lengths and masked frames."""
    hdr = rf.read(2)
    if len(hdr) < 2:
        raise ConnectionError('TV closed the connection')
    fin, op, masked, n = hdr[0] & 0x80, hdr[0] & 0x0F, hdr[1] & 0x80, hdr[1] & 0x7F
    if n == 126:
        n = struct.unpack('!H', rf.read(2))[0]
    elif n == 127:
        n = struct.unpack('!Q', rf.read(8))[0]
    mask = rf.read(4) if masked else None
    data = rf.read(n)
    if mask:
        data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
    return bool(fin), op, data


class TV:
    def __init__(self, host, timeout=30):
        self.host = host
        token = token_get(host)
        q = {'name': base64.b64encode(NAME.encode()).decode()}
        if token:
            q['token'] = token
        path = '/api/v2/channels/samsung.remote.control?' + urllib.parse.urlencode(q)
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE  # the TV's certificate is self-signed; this is a LAN-only connection
        self.sock = ctx.wrap_socket(socket.create_connection((host, 8002), timeout=timeout), server_hostname=host)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f'GET {path} HTTP/1.1\r\nHost: {host}:8002\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                           f'Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n').encode())
        self.rf = self.sock.makefile('rb')
        status = self.rf.readline()
        if b' 101 ' not in status:
            raise ConnectionError(f'TV refused the remote socket: {status.decode(errors="replace").strip()}')
        while self.rf.readline() not in (b'\r\n', b''):
            pass
        if not token:
            print('Waiting for you to press "Allow" on the TV (30 s)...', file=sys.stderr)
        while True:
            msg = self.recv()
            ev = msg.get('event')
            if ev == 'ms.channel.unauthorized':
                raise PermissionError('TV denied access. Allow it under Settings > General > External Device Manager > Device Connection Manager.')
            if ev == 'ms.channel.connect':
                new = (msg.get('data') or {}).get('token')
                if new and new != token:
                    token_set(host, new)
                break
        self.sock.settimeout(None)

    def recv(self):
        buf = b''
        while True:
            fin, op, data = read_frame(self.rf)
            if op == 9:
                self.sock.sendall(frame(data, 10))
                continue
            if op == 8:
                raise ConnectionError('TV closed the connection')
            if op == 10:
                continue
            buf += data
            if fin:
                return json.loads(buf)

    def send(self, obj):
        self.sock.sendall(frame(json.dumps(obj).encode()))

    def key(self, k, cmd='Click'):
        self.send(key_payload(k, cmd))

    def hold(self, k, seconds):
        self.key(k, 'Press')
        time.sleep(seconds)
        self.key(k, 'Release')

    def apps(self):
        self.send({'method': 'ms.channel.emit', 'params': {'event': 'ed.installedApp.get', 'to': 'host'}})
        self.sock.settimeout(15)
        while True:
            msg = self.recv()
            if msg.get('event') == 'ed.installedApp.get':
                return msg['data']['data']


def key_payload(k, cmd='Click'):
    return {'method': 'ms.remote.control',
            'params': {'Cmd': cmd, 'DataOfCmd': k, 'Option': 'false', 'TypeOfRemote': 'SendRemoteKey'}}


# ---- macros ----
# One step per line:  KEY_DOWN | KEY_DOWN x3 | hold KEY_ENTER 2 | wait 1.5 | # comment (shown during play)

KEY_RE = re.compile(r'^KEY_[A-Z0-9_]+$')


def parse_macro(text):
    steps = []
    for n, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        if line.startswith('#'):
            steps.append(('say', line[1:].strip()))
            continue
        p = line.split()
        if len(p) == 2 and p[0] == 'wait':
            steps.append(('wait', float(p[1])))
        elif len(p) == 3 and p[0] == 'hold' and KEY_RE.match(p[1]):
            steps.append(('hold', p[1], float(p[2])))
        elif KEY_RE.match(p[0]) and (len(p) == 1 or (len(p) == 2 and re.match(r'^x\d+$', p[1]))):
            steps.extend([('key', p[0])] * (int(p[1][1:]) if len(p) == 2 else 1))
        else:
            raise ValueError(f'line {n}: cannot read {line!r}')
    return steps


def collapse(keys):
    """['A','A','B'] -> ['A x2','B'] for a readable recording."""
    out = []
    for k in keys:
        if k.startswith('#') or not out or out[-1].split()[0] != k:
            out.append(k)
        else:
            c = out[-1].split()
            out[-1] = f'{k} x{int(c[1][1:]) + 1 if len(c) == 2 else 2}'
    return out


# ---- commands ----

def http_json(url, method='GET'):
    with urllib.request.urlopen(urllib.request.Request(url, method=method), timeout=8) as r:
        body = r.read()
    return json.loads(body) if body.strip() else {}


def info_lines(api):
    d = api.get('device', {})
    return [f'{k}: {d[k]}' for k in INFO_FIELDS if k in d] + [f'apiVersion: {api.get("version")}']


def cmd_info(a):
    print('\n'.join(info_lines(http_json(f'http://{a.host}:8001/api/v2/'))))


def cmd_pair(a):
    TV(a.host)
    print('Paired. Token stored; future commands will not ask again unless the TV forgets it.')


def cmd_keys(a):
    tv = TV(a.host)
    for k in a.keys:
        if not KEY_RE.match(k):
            sys.exit(f'Not a key name: {k} (expected KEY_SOMETHING)')
        tv.key(k)
        time.sleep(a.delay)


def cmd_apps(a):
    for app in sorted(TV(a.host).apps(), key=lambda x: x.get('name', '').lower()):
        print(f"{app.get('appId')}\t{app.get('name')}")


def cmd_launch(a):
    if not re.match(r'^[A-Za-z0-9._-]+$', a.app_id):
        sys.exit('appId may only contain letters, digits, dot, dash and underscore')
    http_json(f'http://{a.host}:8001/api/v2/applications/{a.app_id}', method='POST')
    print('Launch requested.')


REMOTE_KEYS = {'\x1b[A': 'KEY_UP', '\x1b[B': 'KEY_DOWN', '\x1b[C': 'KEY_RIGHT', '\x1b[D': 'KEY_LEFT', '\r': 'KEY_ENTER',
               '\n': 'KEY_ENTER', '\x7f': 'KEY_RETURN', 'b': 'KEY_RETURN', 'h': 'KEY_HOME', 'm': 'KEY_MENU',
               's': 'KEY_SOURCE', 'i': 'KEY_INFO', 't': 'KEY_TOOLS', '+': 'KEY_VOLUP', '-': 'KEY_VOLDOWN',
               **{str(d): f'KEY_{d}' for d in range(10)}}


def cmd_remote(a):
    import termios, tty
    tv = TV(a.host)
    rec = []
    print('Arrows move, Enter = OK, Backspace/b = Back, h = Home, m = Menu/Settings, s = Source, i = Info, t = Tools,\n'
          '+/- volume, 0-9 digits, # = add a comment to the recording, q = quit.', file=sys.stderr)
    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    try:
        tty.setcbreak(fd)
        while True:
            ch = sys.stdin.read(1)
            if ch == '\x1b':
                ch += sys.stdin.read(2)
            if ch == 'q':
                break
            if ch == '#':
                termios.tcsetattr(fd, termios.TCSADRAIN, old)
                rec.append('# ' + input('comment: '))
                tty.setcbreak(fd)
                continue
            k = REMOTE_KEYS.get(ch)
            if k:
                tv.key(k)
                rec.append(k)
                print(k, file=sys.stderr)
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)
    if a.record and rec:
        os.makedirs(os.path.dirname(os.path.abspath(a.record)), exist_ok=True)
        with open(a.record, 'w') as f:
            f.write('\n'.join(collapse(rec)) + '\n')
        print(f'Recorded {len(rec)} steps to {a.record}', file=sys.stderr)


def cmd_play(a):
    with open(a.macro) as f:
        steps = parse_macro(f.read())
    tv = TV(a.host)
    if not a.auto:
        print('Step mode: Enter sends the step, s skips it, q stops. Watch the TV; menus differ by model and firmware.')
    for s in steps:
        if s[0] == 'say':
            print(f'# {s[1]}')
            continue
        label = ' '.join(str(x) for x in s)
        if not a.auto:
            ans = input(f'{label} ? ').strip().lower()
            if ans == 'q':
                return
            if ans == 's':
                continue
        else:
            print(label)
        if s[0] == 'key':
            tv.key(s[1])
            time.sleep(a.delay)
        elif s[0] == 'hold':
            tv.hold(s[1], s[2])
        elif s[0] == 'wait':
            time.sleep(s[1])


def selftest(_=None):
    for size in (5, 200, 70000):
        payload = os.urandom(size)
        fin, op, data = read_frame(io.BytesIO(frame(payload)))
        assert (fin, op, data) == (True, 1, payload), size
    srv = bytes([0x81, 3]) + b'abc'  # unmasked server frame
    assert read_frame(io.BytesIO(srv)) == (True, 1, b'abc')
    assert key_payload('KEY_HOME')['params'] == {'Cmd': 'Click', 'DataOfCmd': 'KEY_HOME', 'Option': 'false', 'TypeOfRemote': 'SendRemoteKey'}
    steps = parse_macro('# open settings\nKEY_MENU\nwait 1.5\nKEY_DOWN x3\nhold KEY_ENTER 2\n')
    assert steps == [('say', 'open settings'), ('key', 'KEY_MENU'), ('wait', 1.5)] + [('key', 'KEY_DOWN')] * 3 + [('hold', 'KEY_ENTER', 2.0)]
    for bad in ('KEY_DOWN x', 'rm -rf /', 'key_down', 'hold KEY_ENTER'):
        try:
            parse_macro(bad)
            raise AssertionError(f'accepted {bad!r}')
        except ValueError:
            pass
    rec = ['KEY_MENU', 'KEY_DOWN', 'KEY_DOWN', 'KEY_DOWN', '# privacy', 'KEY_ENTER']
    assert collapse(rec) == ['KEY_MENU', 'KEY_DOWN x3', '# privacy', 'KEY_ENTER']
    assert parse_macro('\n'.join(collapse(rec))) == [('key', k) if not k.startswith('#') else ('say', 'privacy') for k in rec]
    api = {'version': '2.0.25', 'device': {'modelName': 'QE43Q67BAUXXH', 'wifiMac': 'aa:bb', 'duid': 'uuid:x',
                                           'ip': '192.168.1.5', 'name': "Sibi's TV", 'developerMode': '0'}}
    out = '\n'.join(info_lines(api))
    assert 'QE43Q67BAUXXH' in out and 'developerMode: 0' in out
    assert not any(s in out for s in ('aa:bb', 'uuid', '192.168', 'Sibi')), out
    print('selftest ok')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='cmd', required=True)
    for name, fn in (('info', cmd_info), ('pair', cmd_pair), ('apps', cmd_apps)):
        sp = sub.add_parser(name)
        sp.add_argument('host')
        sp.set_defaults(fn=fn)
    sp = sub.add_parser('keys'); sp.add_argument('host'); sp.add_argument('keys', nargs='+')
    sp.add_argument('--delay', type=float, default=0.6); sp.set_defaults(fn=cmd_keys)
    sp = sub.add_parser('launch'); sp.add_argument('host'); sp.add_argument('app_id'); sp.set_defaults(fn=cmd_launch)
    sp = sub.add_parser('remote'); sp.add_argument('host'); sp.add_argument('--record'); sp.set_defaults(fn=cmd_remote)
    sp = sub.add_parser('play'); sp.add_argument('host'); sp.add_argument('macro')
    sp.add_argument('--auto', action='store_true', help='no per-step confirmation')
    sp.add_argument('--delay', type=float, default=0.7); sp.set_defaults(fn=cmd_play)
    sub.add_parser('selftest').set_defaults(fn=selftest)
    a = p.parse_args()
    try:
        a.fn(a)
    except (OSError, ConnectionError, PermissionError) as e:
        sys.exit(f'{type(e).__name__}: {e}')


if __name__ == '__main__':
    main()
