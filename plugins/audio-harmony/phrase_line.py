"""Offline, beat-aligned solo line. Input stems, polyphonic detections and pulse, never a song title."""
import numpy as np
from scipy.fft import rfft, irfft


def voice_frames(y, sr=11025):
    """Normalized periodicity at a 10 ms hop. Input is a mono vocal stem."""
    width = 768
    x = np.lib.stride_tricks.sliding_window_view(np.pad(y, width//2), width)[::110]
    pitch = np.arange(39, 76, .2)
    lag = sr / (440 * 2**((pitch-69)/12))
    cc, energy = [], []
    for k in range(0, len(x), 500):
        w = x[k:k+500]
        w = w - w.mean(1, keepdims=True)
        a = irfft(abs(rfft(w, n=2*width))**2, axis=1)[:, :174]
        acc = np.c_[np.zeros(len(w)), np.cumsum(w*w, 1)]
        r = np.arange(a.shape[1])
        sim = 2*a / (acc[:, width-r]+acc[:, -1:]-acc[:, r]+1e-7)
        cc.extend([np.interp(lag, r, row) for row in sim])
        energy.extend(np.sqrt(acc[:, -1]/width))
    return dict(cc=np.array(cc, dtype='f'), e=np.array(energy),
                t=np.arange(len(x))*110/sr, p=pitch)


def repeated_evidence(path, edges, div):
    """Vote within matching two-bar phrases. Never synthesize through a rest."""
    keys = np.array([-100 if n is None else n for n in path])
    result = list(path)
    width = 8*div
    for i in range(0, len(keys), 4*div):
        left = max(0, i-2*div)
        right = min(len(keys), left+width)
        x = keys[left:right]
        if (x>=0).sum()<.5*width:
            continue
        matches = []
        for j in range(left%(4*div),len(keys)-(right-left)+1,4*div):
            if abs(j-left)<width:
                continue
            y = keys[j:j+len(x)]
            active = (x>=0)&(y>=0)
            diff = y[active]-x[active]
            if len(diff)<.43*width:
                continue
            same, shift = max(((diff==s).sum(),s) for s in (0,-1,1))
            if same>=.48*width and same>=.63*len(diff):
                matches.append((same,j-left,shift))
        for k in range(i,min(i+4*div,right)):
            if path[k] is None:
                continue
            scores=edges[k][0]
            votes=np.zeros_like(scores)
            for _,offset,shift in sorted(matches,reverse=True)[:6]:
                target=keys[k+offset]-shift
                if 0<=target<len(votes):
                    votes[target]+=1
            target=int(votes.argmax())
            if votes[target]<2 or votes[target]<=votes[path[k]]:
                continue
            if scores[target] >= .54*scores[path[k]] or abs(target-path[k])==12:
                result[k]=target
    return result


def phrase_line(frames, backing, voice, bpm, pickup, duration):
    period = 60/bpm
    div = 2 if bpm >= 98 else 4
    unit = period/div
    t, p, cc, e = [frames[k] for k in ('t', 'p', 'cc', 'e')]
    ref = max(.0001, np.percentile(e, 93))
    valid = (e > .115*ref) & (cc.max(axis=1) > .56)
    f0 = p[np.argmax(cc + .003*(p-58), axis=1)]
    on = np.array([n['start'] for n in backing if n['score'] >= .45])
    base = pickup*period
    offsets = np.exp(2j*np.pi*(on-base)/unit)
    phase = np.angle(offsets.mean())/(2*np.pi) if len(on) else 0
    base += unit*phase
    if base < 0:
        base += unit
    grid = np.arange(base, duration, unit)
    # Pool four bars at a time. Limit local drift to avoid changing subdivisions.
    starts = []
    for i in range(0, len(grid), 16*div):
        here = grid[i]
        win = offsets[(on >= here-period) & (on < here+17*period)]
        delta = np.angle(win.mean()*np.exp(-2j*np.pi*phase))/(2*np.pi) if len(win)>6 else 0
        starts.extend(grid[i:i+16*div] + unit*np.clip(delta, -.08, .08))
    slots = [[] for _ in grid]
    for n in voice:
        idx = round((n['start']-base)/unit)
        if 0 <= idx < len(grid) and n['score'] >= .36:
            slots[idx].append(n)
    midi = np.arange(48, 74)
    edges = []
    for i, start in enumerate(starts):
        # Nearby stable pitches help discriminate glides from scale tones, including modulations.
        if i % (4*div) == 0:
            a,b = np.searchsorted(t,[start-13*period, start+17*period])
            hist = np.bincount(np.rint(f0[a:b][valid[a:b]]).astype(int)%12, minlength=12)
            prior = np.minimum(1, hist[midi%12]/max(1,hist.max()*.38))
        l,h = np.searchsorted(t, [start+.015, start+unit+.021])
        ok = valid[l:h]
        if ok.sum() < max(4, .23*(h-l)):
            edges.append(None)
            continue
        pitches = f0[l:h][ok]
        w = np.clip(e[l:h][ok]/ref, .1, 1.)
        diff = abs(pitches[:, None]-midi[None,:])
        support = np.exp(-.5*(diff/.72)**2)
        harmonic = np.exp(-.5*((diff-12)/.7)**2)
        votes = np.average(support+.46*harmonic, axis=0, weights=w)
        bp = np.zeros(len(midi))
        for n in slots[i]:
            m = n['pitch']['midi']
            bp[midi == m] = np.maximum(bp[midi == m], n['score'])
        score = votes + .27*prior + .39*bp
        if score.max() < .48:
            edges.append(None)
            continue
        a,b,c = np.searchsorted(t, [start-.09, start+.05, start+.13])
        dip = e[a:b].min(initial=ref) / max(.01, e[b:c].max(initial=0))
        edges.append((score, bp, dip, float(w.mean())))
    # Decode each uninterrupted phrase with a soft interval cost, preserving strong leaps.
    path = [None]*len(grid)
    dist = abs(midi[:,None]-midi[None,:])
    move = .115*(dist>0)+.033*np.maximum(0,dist-3)+.12*(dist>8)
    k = 0
    while k < len(grid):
        if edges[k] is None:
            k += 1
            continue
        prev = edges[k][0]
        back = []
        j = k+1
        while j<len(grid) and edges[j] is not None:
            z = prev[:,None]-move
            back.append(z.argmax(axis=0))
            prev = z.max(axis=0)+edges[j][0]
            j += 1
        ix = int(prev.argmax())
        for pos in range(j-1,k-1,-1):
            path[pos] = ix
            if pos>k:
                ix = int(back[pos-k-1][ix])
        k = j
    path = repeated_evidence(path, edges, div)
    out = []
    for i, ix in enumerate(path):
        if ix is None:
            continue
        _, bp, dip, power = edges[i]
        m = int(midi[ix])
        last = out[-1] if out else None
        if last and last['midi']==m and i-last['end']<=1:
            # A repeated syllable needs a new onset. A held vowel just rings.
            separate = (dip<.56 and bp[ix]>.39) or dip<.24 or (bp[ix]>.62 and i%2==0)
            # Soft metrical reiteration for distinct syllables in a run of one pitch.
            if i-last['step'] >= 3 and (bp[ix] > .41 or dip < .47) and i%2==0:
                separate = True
            if not separate or i-last['step']<2:
                last['end'] = i+1
                continue
        out.append(dict(step=i, end=i+1, midi=m, power=round(power,3)))
    return dict(offset=base/period, div=div, line=out)
