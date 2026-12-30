#!/usr/bin/env python3
"""Writes assets/oh-dark.css: OptimHire's own screens in the dark theme.

Every colour rule of OptimHire's stylesheet is written again with its dark counterpart, same
selector, so every one of their screens follows. Run it after merging an OptimHire update:
    python3 tools/dark-css.py "<extension folder>"
"""
import colorsys, glob, os, re, sys
ext = sys.argv[1]
src = re.sub(r'/\*.*?\*/', '', open(sorted(glob.glob(os.path.join(ext, 'tabs/autofillZeroCredits.*.css')))[0], encoding='utf-8').read(), flags=re.S)
SURFACE, RAISE, LINE, STRONG = '#171b22', '#1f2530', '#2a313d', '#3b4453'
hx = lambda r, g, b: '#%02x%02x%02x' % tuple(round(x * 255) for x in (r, g, b))
hsl = lambda h, s, l: hx(*colorsys.hls_to_rgb(h, l, s))

def dark(role, rgb):
    r, g, b = (x / 255 for x in rgb)
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    spread = max(r, g, b) - min(r, g, b)
    if role == 'bg':
        if l < .6: return None
        if spread < .045 or (l < .75 and spread < .12):
            return SURFACE if l > .985 else RAISE if l > .945 else LINE if l > .88 else STRONG
        return hsl(h, min(s, .45), .15 + (1 - l) * .4) if l > .75 else None
    if role == 'text':
        if spread < .11: return '#e8ecf3' if l < .25 else '#c9d1dd' if l < .4 else '#98a4b5' if l < .6 else '#7d899b' if l < .75 else None
        return hsl(h, min(s, .9), .72) if l < .68 else None
    if spread < .11: return None if l > .985 else LINE if l > .87 else STRONG if l > .6 else '#98a4b5'
    return hsl(h, min(s, .45), .34) if l > .72 else None

ROLE = {'background-color': 'bg', 'color': 'text', 'border-color': 'line', 'border-top-color': 'line', '--tw-ring-color': 'line'}
def rule(sel, body):
    out = []
    for d in body.split(';'):
        k, _, v = d.partition(':')
        role = ROLE.get(k.strip())
        m = role and (re.fullmatch(r'rgb\((\d+) (\d+) (\d+)/var\([^)]*\)\)', v.strip()) or re.fullmatch(r'#([0-9a-f]{6})', v.strip()))
        if not m: continue
        rgb = [int(x) for x in m.groups()] if len(m.groups()) == 3 else [int(m[1][i:i + 2], 16) for i in (0, 2, 4)]
        c = dark(role, rgb)
        if c: out.append(k.strip() + ':' + c)
    return sel.strip() + '{' + ';'.join(out) + '}' if out else ''

css = ['/* Written by tools/dark-css.py: OptimHire\'s own screens in the dark theme. Do not edit by hand. */',
 ':root{color-scheme:dark;--light:#1f2530;--gray-100:#1f2530;--gray-200:#2a313d;--gray-300:#3b4453;--gray-400:#3b4453;--gray-500:#7d899b;--gray-600:#98a4b5;--gray-700:#c9d1dd;--gray-800:#e8ecf3;--gray-900:#e8ecf3}',
 '*,:before,:after{border-color:#2a313d}']
for m in re.finditer(r'([^{}]+)\{([^{}]*)\}', src):
    if m[1].strip().startswith(('*', '@', ':root', '0%', '50%', 'html,body')): continue
    r = rule(m[1], m[2])
    if r: css.append(r)
css += [
 'html,body{background-color:#0f1217;color:#e8ecf3}',
 '.gradient-border{background:linear-gradient(#171b22,#171b22) padding-box padding-box,linear-gradient(90deg,#3b82f6,#a78bfa) border-box}',
 'input:not([type=checkbox]):not([type=radio]),textarea,select{color:#e8ecf3}',
 'input::placeholder,textarea::placeholder,.editor:empty:before{color:#7d899b}',
 '#__plasmo>div{background-color:#0f1217}',
 '.font-color-blue,.text-\\[\\#0a6ed4\\]{color:#7fb0ff}',
 '*{scrollbar-width:thin;scrollbar-color:#3b4453 transparent}',
 'textarea,select{background-color:#1f2530}',
 '[style*="padding-box"]{background:linear-gradient(#171b22,#171b22) padding-box,linear-gradient(90deg,#00bdf7,#1f5bff,#931fff) border-box!important}',
 'img[src*="threeStar"]{filter:invert(1) hue-rotate(180deg);mix-blend-mode:screen}',
 '.rounded-full.transition-transform.bg-white{background-color:#fff}',
 '/* icons drawn in black or dark grey */',
 'svg [stroke="black"]{stroke:#98a4b5}',
 ','.join('img[src*="%s"]' % n for n in ('angle-small-down', 'arrow-right', 'delete.', 'document.', 'pen-lgt-black', 'step-forward', 'stop.')) + '{filter:invert(1) brightness(.85)}',
 'img[src*="logo-wide"]{filter:brightness(1.8)}']
open(os.path.join(ext, 'assets/oh-dark.css'), 'w', encoding='utf-8').write('\n'.join(css) + '\n')
print(len(css), 'rules')
