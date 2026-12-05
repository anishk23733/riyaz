# Step 2 of 2: bake a 0.3 s crossfade (gain-compensated for how alike the two ends are) into each loop,
# keep ~1 s of real attack before it, prepend 60 ms silence with a one-sample timing marker at 5 ms
# (the app finds it after decoding to undo MP3 decoder padding), encode MP3 (LAME V4, 48 kHz mono)
# and write samples.json (loop points, measured cents, steady point, marker time).
import numpy as np, soundfile as sf, json, subprocess, os
from scipy.signal import resample_poly
SR=48000; SRC='/tmp/hinge/Sounds/'; OUT='/tmp/hnew/out/'; os.makedirs(OUT,exist_ok=True)
NAMES=['C','Cs','D','Ds','E','F','Fs','G','Gs','A','As','B']
prep={s['name']:s for s in json.load(open('/tmp/hnew/prep.json'))}
def rms(v): return float(np.sqrt(np.mean(v*v))+1e-12)
def onset_of(x, sr):
    n=min(len(x),sr); pk=np.abs(x[:n]).max()
    return int(np.argmax(np.abs(x[:n])>0.05*pk))/sr
man=[]; gs=[p['g'] for p in prep.values() if p['g']]
for midi in range(36,75):
    nm=NAMES[midi%12]+str(midi//12-1); p=prep[nm]
    hn='harmonium-'+NAMES[midi%12].lower().replace('s','#')+str(midi//12-1)+'.wav'
    x,_=sf.read(SRC+hn); y=resample_poly(x,1,2)
    o=int(np.argmax(np.abs(y[:SR])>0.05*np.abs(y[:SR]).max())); pre=int(0.02*SR); s0=max(0,o-pre)
    a=s0+int(round(p['a']*SR)); b=s0+int(round(p['b']*SR))
    k=int(0.3*SR); c=np.dot(y[b-k:b],y[a-k:a])/np.sqrt(np.dot(y[b-k:b],y[b-k:b])*np.dot(y[a-k:a],y[a-k:a]))
    w=np.linspace(0,1,k,endpoint=False); comp=1/np.sqrt((1-w)**2+w**2+2*w*(1-w)*max(c,0))
    z=y.copy(); z[b-k:b]=((1-w)*y[b-k:b]+w*y[a-k:a])*comp
    clip=np.concatenate([z[s0:b], y[a:a+int(0.12*SR)]])
    g=p['g'] if p['g'] else float(np.sqrt(prep['F4']['g']*prep['G4']['g']))
    clip=clip*g*0.85
    clip[:int(0.003*SR)]*=np.linspace(0,1,int(0.003*SR)); MK=int(0.06*SR); clip=np.concatenate([np.zeros(MK),clip]); clip[int(0.005*SR)]=0.9
    pk=np.abs(clip).max()
    sf.write('/tmp/hnew/tmp.wav',clip.astype(np.float32),SR,subtype='FLOAT')
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i','/tmp/hnew/tmp.wav','-c:a','libmp3lame','-q:a','4','-ar','48000','-ac','1',OUT+nm+'.mp3'],check=True)
    # decode as a browser would (ffmpeg keeps the encoder delay trimmed? record what it gives)
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i',OUT+nm+'.mp3','-f','wav','/tmp/hnew/dec.wav'],check=True)
    d,_=sf.read('/tmp/hnew/dec.wav'); n=int(0.02*SR); mk=np.argmax(np.abs(d[:n]))/SR; delta=0
    a+=MK; b+=MK
    la,lb=(a-s0)/SR,(b-s0)/SR
    env=np.sqrt(np.convolve(clip*clip,np.ones(960)/960,'same')); lr=rms(clip[a-s0:b-s0])
    st=(np.argmax(env[int(pre)+MK:]>0.85*lr)+pre+MK)/SR
    st=max(st, MK/SR+0.12); st=min(st, la)
    f0n=440*2**((midi-69)/12)
    man.append(dict(file=nm+'.mp3',midi=midi,loopStart=round(la+delta,5),loopEnd=round(lb+delta,5),cents=round(1200*np.log2(p['f0']/f0n),2),steady=round(st,4),start=round(MK/SR,4),marker=round(mk,5)))
    print(nm, f"peak={pk:.2f} marker={mk*1000:.2f}ms steady={st:.2f} size={os.path.getsize(OUT+nm+'.mp3')//1024}K c={c:.2f}")
json.dump(man,open(OUT+'samples.json','w'),indent=1)
