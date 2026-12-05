# Step 1 of 2: choose each note's loop.
# Source: Hingemonium's Sounds/harmonium-*.wav (96 kHz, full-length notes of the Euterpea Studio harmonium,
# Freesound #330410 by donyaquick, CC0). Set SRC to that folder; old riyaz WAVs (for loudness matching) under /tmp/riyaz.
# Finds the steadiest 3.0-3.6 s stretch whose two ends match (level, spectrum), aligns the seam to the waveform.
import numpy as np, soundfile as sf, json, subprocess, os, sys
from scipy.signal import resample_poly
SR=48000; SRC='/tmp/hinge/Sounds/'; OUT='/tmp/hnew/'
NAMES=['C','Cs','D','Ds','E','F','Fs','G','Gs','A','As','B']
old={s['file'][:-4]:s for s in json.load(open('/tmp/riyaz/harmonium/samples.json'))}
def rms(v): return float(np.sqrt(np.mean(v*v))+1e-12)
def f0est(seg, f0):
    N=1<<19; X=np.abs(np.fft.rfft(seg*np.hanning(len(seg)),N)); f=np.fft.rfftfreq(N,1/SR)
    num=den=0
    for k in range(1,13):
        m=(f>k*f0*0.98)&(f<k*f0*1.02); i=np.where(m)[0][np.argmax(X[m])]
        a,b,c=np.log(X[i-1:i+2]+1e-12); p=0.5*(a-c)/(a-2*b+c); fk=(i+p)*SR/N
        w=X[i]; num+=w*fk/k; den+=w
    return num/den
def onset_of(x):
    n=min(len(x),SR); pk=np.abs(x[:n]).max()
    return int(np.argmax(np.abs(x[:n])>0.05*pk))
man=[]
for midi in range(36,75):
    nm=NAMES[midi%12]+str(midi//12-1); hn='harmonium-'+NAMES[midi%12].lower().replace('s','#')+str(midi//12-1)+'.wav'
    x,sr=sf.read(SRC+hn); y=resample_poly(x,1,2)
    o=onset_of(y)
    env=np.sqrt(np.convolve(y*y,np.ones(2400)/2400,'same')); pk=env.max()
    off=np.where(env>0.3*pk)[0][-1]
    f0n=440*2**((midi-69)/12); per=SR/f0n
    W=int(0.05*SR)
    def feat(t):
        s=y[t-W:t+W]; S=np.abs(np.fft.rfft(s*np.hanning(len(s)),8192))[:2000]
        return rms(s), np.log(S+1e-6)
    best=None
    amin=o+int(0.7*SR); amax=min(o+int(1.8*SR), off-int(4.2*SR))
    for a in range(amin, max(amin+1,amax), int(0.05*SR)):
        ra,Sa=feat(a)
        for L in np.arange(3.0,3.61,0.05):
            b=a+int(L*SR)
            if b+int(0.2*SR)>off: continue
            rb,Sb=feat(b)
            cost=abs(20*np.log10(rb/ra)) + 0.15*np.mean(np.abs(Sa-Sb))
            if best is None or cost<best[0]: best=(cost,a,b)
    cost,a,b=best
    # fine-align b to a within +-1 period by waveform correlation (20 ms)
    k=int(0.02*SR); ref=y[a:a+k]; bestc=-2; bb=b
    for d in range(-int(per)-2,int(per)+3):
        c=np.dot(ref,y[b+d:b+d+k])/np.sqrt(np.dot(ref,ref)*np.dot(y[b+d:b+d+k],y[b+d:b+d+k]))
        if c>bestc: bestc,bb=c,b+d
    b=bb
    X=int(0.3*SR); z=y.copy()
    w=np.linspace(0,1,X,endpoint=False)
    z[b-X:b]=(1-w)*y[b-X:b]+w*y[a-X:a]
    pre=int(0.02*SR); s0=max(0,o-pre)
    clip=np.concatenate([z[s0:b], y[a:a+int(0.12*SR)]])
    # level: match the old recording's loop RMS (keeps the app's current balance)
    od=old.get(nm)
    if od:
        ox,osr=sf.read('/tmp/riyaz/harmonium/'+od['file']); seg=ox[int(od['loopStart']*osr):int(od['loopEnd']*osr)]
        target=rms(seg)
    else: target=None
    loop=z[a:b]; g=(target/rms(loop)) if target else None
    man.append(dict(name=nm,midi=midi,a=(a-s0)/SR,b=(b-s0)/SR,corr=round(bestc,3),cost=round(cost,2),g=g,f0=f0est(y[a:b],f0n)))
    sf.write(OUT+nm+'.wav',clip,SR,subtype='FLOAT')
    print(nm, f"onset={o/SR:.3f} loop={man[-1]['a']:.2f}-{man[-1]['b']:.2f} corr={bestc:.3f} cost={cost:.2f} cents={1200*np.log2(man[-1]['f0']/f0n):+.1f} g={g if g is None else round(g,2)}")
json.dump(man,open(OUT+'prep.json','w'),indent=0)
