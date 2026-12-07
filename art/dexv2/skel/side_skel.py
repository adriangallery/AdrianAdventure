# Genera esqueletos de perfil (mirando al este) para hablar y coger. Uso: python3 side_skel.py <dir_dex>
import json,math,sys,os
from PIL import Image,ImageDraw
D=sys.argv[1]; W,H=72,112
base={k['label']:[k['x']*W,k['y']*H,k.get('z_index',0)] for k in json.load(open(os.path.join(D,'art/dexv2/raw/side_kp.json')))}
UP=12.8; FO=14.5
def arm(sh,a_up,a_fo):
    # ángulos en grados desde la vertical hacia abajo; positivo = hacia delante (este)
    ex=sh[0]+math.sin(math.radians(a_up))*UP; ey=sh[1]+math.cos(math.radians(a_up))*UP
    wx=ex+math.sin(math.radians(a_fo))*FO; wy=ey+math.cos(math.radians(a_fo))*FO
    return (ex,ey),(wx,wy)
def frame(near,far,body=(0,0),lean=0,knee=0):
    # near/far = (ángulo brazo, ángulo antebrazo); body = desplazamiento del tronco; lean = px de la cabeza hacia delante; knee = px rodillas adelante
    k={l:list(v) for l,v in base.items()}
    bx,by=body
    for l in ['NOSE','RIGHT EYE','LEFT EYE','RIGHT EAR','LEFT EAR','NECK','RIGHT SHOULDER','LEFT SHOULDER']:
        k[l][0]+=bx+lean; k[l][1]+=by
    for l in ['RIGHT HIP','LEFT HIP']:
        k[l][0]+=bx; k[l][1]+=by
    for l in ['RIGHT KNEE','LEFT KNEE']:
        k[l][0]+=knee; k[l][1]+=by*0.5
    out=[]
    def put(l,x,y,z): out.append({'label':l,'x':round(x/W,4),'y':round(y/H,4),'z_index':z})
    for l in ['NOSE','RIGHT EYE','LEFT EYE','RIGHT EAR','LEFT EAR','NECK']: put(l,*k[l][:2],8)
    for l in ['LEFT HIP','LEFT KNEE','LEFT LEG']: put(l,*k[l][:2],3)
    for l in ['RIGHT HIP','RIGHT KNEE','RIGHT LEG']: put(l,*k[l][:2],12)
    (e,w)=arm(k['LEFT SHOULDER'],*far); put('LEFT SHOULDER',*k['LEFT SHOULDER'][:2],0); put('LEFT ELBOW',*e,1); put('LEFT ARM',*w,2)
    (e,w)=arm(k['RIGHT SHOULDER'],*near); put('RIGHT SHOULDER',*k['RIGHT SHOULDER'][:2],15); put('RIGHT ELBOW',*e,16); put('RIGHT ARM',*w,17)
    return out
R=(2,8); RF=(-2,4)
TALK=[frame(R,RF),
      frame((14,60),RF),            # antebrazo sale hacia delante a la cintura
      frame((18,115),RF,(0,0),1),   # mano sube al pecho, palma
      frame((22,140),(4,14),(0,0),1),# mano arriba explicando
      frame((16,100),(6,30)),        # baja un poco, el otro brazo acompaña
      frame((26,125),(4,14),(0,0),1),# empuja hacia delante
      frame((12,70),RF),
      frame(R,RF)]
PICK=[frame(R,RF),
      frame((10,30),(4,20),(1,2),2,1),
      frame((30,45),(10,30),(2,5),4,3),
      frame((45,60),(14,36),(2,7),5,4),   # alcanza abajo y delante
      frame((45,60),(14,36),(2,7),5,4),
      frame((25,110),(8,24),(1,3),3,2),  # sube la mano al pecho con el objeto
      frame((15,120),RF,(0,1),1,1),
      frame((14,118),RF)]
json.dump(TALK,open(os.path.join(D,'art/dexv2/raw/talk_side_kp2.json'),'w'))
json.dump(PICK,open(os.path.join(D,'art/dexv2/raw/pick_side_kp.json'),'w'))
bones=[('NECK','NOSE'),('RIGHT SHOULDER','RIGHT ELBOW'),('RIGHT ELBOW','RIGHT ARM'),('LEFT SHOULDER','LEFT ELBOW'),('LEFT ELBOW','LEFT ARM'),('RIGHT HIP','RIGHT KNEE'),('RIGHT KNEE','RIGHT LEG'),('LEFT HIP','LEFT KNEE'),('LEFT KNEE','LEFT LEG'),('NECK','RIGHT HIP'),('NECK','LEFT HIP')]
src=Image.open(os.path.join(D,'pad_side.png')).convert('RGBA')
for name,frs in [('talk',TALK),('pick',PICK)]:
    S=4;sh=Image.new('RGBA',(W*S*len(frs),H*S),(40,40,60,255));d=ImageDraw.Draw(sh)
    for i,fr in enumerate(frs):
        im=src.resize((W*S,H*S),Image.NEAREST); im.putalpha(im.getchannel('A').point(lambda a:a//3)); sh.alpha_composite(im,(i*W*S,0))
        p={k['label']:(k['x']*W*S+i*W*S,k['y']*H*S) for k in fr}
        for a,b in bones: d.line([p[a],p[b]],fill=(255,80,80) if 'RIGHT' in a+b else (80,160,255),width=3)
    sh.save(os.path.join(D,f'skel_{name}.png'))
print('ok')
