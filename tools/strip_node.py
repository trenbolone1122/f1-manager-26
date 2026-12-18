# Removes a named node (and its subtree) from the scene graph of GLB files, in place. Mesh data stays in the file.
import json, struct, sys
name = sys.argv[1]
for p in sys.argv[2:]:
    b = open(p, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); rest = b[20 + n:]
    ids = [i for i, nd in enumerate(j['nodes']) if nd.get('name') == name]
    for nd in j['nodes']:
        if 'children' in nd: nd['children'] = [c for c in nd['children'] if c not in ids]
    for s in j['scenes']: s['nodes'] = [c for c in s['nodes'] if c not in ids]
    js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
    out = b'glTF' + struct.pack('<II', 2, 12 + 8 + len(js) + len(rest)) + struct.pack('<I', len(js)) + b'JSON' + js + rest
    open(p, 'wb').write(out); print(p, 'removed', ids)
