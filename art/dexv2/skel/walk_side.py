import json,math,sys,os
from PIL import Image,ImageDraw
kp={k['label']:k for k in json.load(open(os.path.join(os.path.dirname(__file__),'..','raw','side_kp.json')))}
W,H=72,112
P=lambda l:(kp[l]['x']*W,kp[l]['y']*H)
hipY=(P('RIGHT HIP')[1]+P('LEFT HIP')[1])/2
groundY=max(P('RIGHT LEG')[1],P('LEFT LEG')[1])
thigh=P('RIGHT KNEE')[1]-P('RIGHT HIP')[1]; shin=P('RIGHT LEG')[1]-P('RIGHT KNEE')[1]
upper=P('RIGHT ELBOW')[1]-P('RIGHT SHOULDER')[1]; fore=P('RIGHT ARM')[1]-P('RIGHT ELBOW')[1]
TH=[ 26, 16,  2,-12,-24, -6, 14, 24]
KN=[  4, 14,  2,  2,  8, 40, 36, 18]
ARMS=[-24,-14, 0, 12, 24, 14, 0,-12]
def legpts(ph,hx,hy):
  t=math.radians(TH[ph]); s=math.radians(TH[ph]-KN[ph])
  kx=hx+math.sin(t)*thigh; ky=hy+math.cos(t)*thigh
  return (kx,ky),(kx+math.sin(s)*shin, ky+math.cos(s)*shin)
frames=[]
for f in range(8):
  phR=f; phL=(f+4)%8
  hxR,_=P('RIGHT HIP'); hxL,_=P('LEFT HIP')
  _,aR=legpts(phR,hxR,0); _,aL=legpts(phL,hxL,0)
  low=max(aR[1],aL[1]); dy=(groundY-low)-hipY   # shift so lowest foot on ground
  out=[]
  def put(l,x,y,z): out.append({'label':l,'x':round(x/W,4),'y':round(y/H,4),'z_index':z})
  lean=1.5
  for l,z in [('NOSE',9),('RIGHT EYE',10),('LEFT EYE',7),('RIGHT EAR',11),('LEFT EAR',6),('NECK',8)]:
    x,y=P(l); put(l,x+lean,y+dy+ (hipY- hipY),z)
  # upper body follows hips vertically
  for side,ph,zs in [('RIGHT',phR,12),('LEFT',phL,3)]:
    hx,hy0=P(side+' HIP'); hy=hy0+dy
    (kx,ky),(ax,ay)=legpts(ph,hx,hy)
    put(side+' HIP',hx,hy,zs); put(side+' KNEE',kx,ky,zs+1); put(side+' LEG',ax,ay,zs+2)
    sx,sy=P(side+' SHOULDER'); sx+=lean; sy+=dy
    a=math.radians(ARMS[ph]); e=math.radians(ARMS[ph]+ (25 if ARMS[ph]>=0 else 10))
    ex=sx+math.sin(a)*upper; ey=sy+math.cos(a)*upper
    za=15 if side=='RIGHT' else 0
    put(side+' SHOULDER',sx,sy,za); put(side+' ELBOW',ex,ey,za+1); put(side+' ARM',ex+math.sin(e)*fore,ey+math.cos(e)*fore,za+2)
  # head y follows
  for o in out:
    pass
  frames.append(out)
# fix: head/neck got dy added already
json.dump(frames,open('walk_side_kp2.json','w'))
S=4;sheet=Image.new('RGBA',(W*S*8,H*S),(40,40,60,255));d=ImageDraw.Draw(sheet)
bones=[('NECK','NOSE'),('RIGHT SHOULDER','RIGHT ELBOW'),('RIGHT ELBOW','RIGHT ARM'),('LEFT SHOULDER','LEFT ELBOW'),('LEFT ELBOW','LEFT ARM'),('RIGHT HIP','RIGHT KNEE'),('RIGHT KNEE','RIGHT LEG'),('LEFT HIP','LEFT KNEE'),('LEFT KNEE','LEFT LEG'),('NECK','RIGHT HIP'),('NECK','LEFT HIP'),('NECK','RIGHT SHOULDER'),('NECK','LEFT SHOULDER')]
for i,fr in enumerate(frames):
  p={k['label']:(k['x']*W*S+i*W*S,k['y']*H*S) for k in fr}
  for a,b in bones: d.line([p[a],p[b]],fill=(255,80,80) if 'RIGHT' in a+b else (80,160,255),width=3)
  d.line([(i*W*S,groundY*S),((i+1)*W*S,groundY*S)],fill=(120,120,120))
sheet.save('walk_side_skel2.png'); print('ok',groundY)
