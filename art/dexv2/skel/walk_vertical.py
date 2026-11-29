import json,math,sys
W,H=72,112
src=json.load(open(sys.argv[1])); out_f=sys.argv[2]; toward=sys.argv[3]=='south'
kp={k['label']:(k['x']*W,k['y']*H) for k in src}
# 8 fotogramas: pierna derecha adelantada en 0, pasa en 2, izquierda adelantada en 4, pasa en 6
# de frente, la pierna que avanza (hacia cámara) baja el pie en pantalla (+y) y la que va atrás lo sube; la rodilla de la que pasa se levanta
LIFT=[0,5,8,3,0,0,0,0]
KNEE=[0,5,8,3,0,0,0,0]
FWD =[3,2,0,-2,-3,-2,0,2]
ARMS=[-4,-2,0,2,4,2,0,-2]
BOB =[1,0,-1,0,1,0,-1,0]
frames=[]
for f in range(8):
  o=[]
  def put(l,x,y,z): o.append({'label':l,'x':round(x/W,4),'y':round(y/H,4),'z_index':z})
  b=BOB[f]
  for l in ['NOSE','RIGHT EYE','LEFT EYE','RIGHT EAR','LEFT EAR','NECK','RIGHT SHOULDER','LEFT SHOULDER']:
    x,y=kp[l]; put(l,x,y-b,8 if toward else 2)
  for side,ph in [('RIGHT',f),('LEFT',(f+4)%8)]:
    sgn=1 if toward else -1
    hx,hy=kp[side+' HIP']; put(side+' HIP',hx,hy-b,5)
    kx,ky=kp[side+' KNEE']; put(side+' KNEE',kx,ky-b-KNEE[ph]+sgn*FWD[ph]*0.5,6 if FWD[ph]*sgn>=0 else 4)
    ax,ay=kp[side+' LEG']; put(side+' LEG',ax,ay-LIFT[ph]+sgn*FWD[ph],7 if FWD[ph]*sgn>=0 else 3)
    ex,ey=kp[side+' ELBOW']; wx,wy=kp[side+' ARM']
    a=-ARMS[ph]*sgn   # brazo contrario a la pierna del mismo lado
    put(side+' ELBOW',ex,ey-b+a*0.4,9 if toward else 1); put(side+' ARM',wx,wy-b+a,10 if toward else 0)
  frames.append(o)
json.dump(frames,open(out_f,'w')); print('ok')
