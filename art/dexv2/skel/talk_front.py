import json,math,sys
from PIL import Image,ImageDraw
W,H=72,112
FRONT=[{"x":0.5572,"y":0.1812,"label":"NOSE"},{"x":0.4891,"y":0.3136,"label":"NECK"},{"x":0.3651,"y":0.3181,"label":"RIGHT SHOULDER"},{"x":0.3756,"y":0.4349,"label":"RIGHT ELBOW"},{"x":0.4,"y":0.5583,"label":"RIGHT ARM"},{"x":0.6131,"y":0.3091,"label":"LEFT SHOULDER"},{"x":0.6131,"y":0.4326,"label":"LEFT ELBOW"},{"x":0.6061,"y":0.5583,"label":"LEFT ARM"},{"x":0.4454,"y":0.5337,"label":"RIGHT HIP"},{"x":0.4314,"y":0.72,"label":"RIGHT KNEE"},{"x":0.414,"y":0.9019,"label":"RIGHT LEG"},{"x":0.5642,"y":0.5359,"label":"LEFT HIP"},{"x":0.5502,"y":0.72,"label":"LEFT KNEE"},{"x":0.5502,"y":0.8974,"label":"LEFT LEG"},{"x":0.5083,"y":0.1587,"label":"RIGHT EYE"},{"x":0.5886,"y":0.1632,"label":"LEFT EYE"},{"x":0.4559,"y":0.152,"label":"RIGHT EAR"},{"x":0.5642,"y":0.1542,"label":"LEFT EAR"}]
kp={k['label']:(k['x']*W,k['y']*H) for k in FRONT}
up=kp['RIGHT ELBOW'][1]-kp['RIGHT SHOULDER'][1]; fo=kp['RIGHT ARM'][1]-kp['RIGHT ELBOW'][1]
# brazo: ángulos en grados desde la vertical hacia FUERA del cuerpo (upper) y del antebrazo relativo; negativo = hacia dentro/delante
# (sh_out, fore_angle_abs) ; fore_angle_abs medido desde la vertical, positivo hacia fuera, 180 = arriba
POSES={ # (R_upper, R_fore, L_upper, L_fore, sway_px)
 'rest':   (  8,  4,   8,  4, 0),
 'expl1':  ( 12, -75,  8,  4, 0),   # mano der. delante del pecho
 'expl2':  ( 16, -95, 10,  6, 1),   # sube un poco
 'open':   ( 28,  80, 28,  80, 0),  # ambas manos abiertas a los lados (palmas arriba)
 'open2':  ( 24,  62, 24,  62,-1),
 'point':  ( 70,  80,  8,  4, 1),   # señala a un lado
 'shrug':  ( 30, 150, 30, 150, 0),  # encoge: manos arriba
 'expl3':  (  8,  4, 12, -75,-1),   # mano izq. delante
}
SEQ=['rest','expl1','expl2','expl1','open','open2','expl3','rest']
def arm(side,su,fa,sway):
  sx,sy=kp[side+' SHOULDER']; sx+=sway
  out=-1 if side=='RIGHT' else 1   # RIGHT = lado izquierdo de la imagen (character's right, facing camera)
  a=math.radians(su); ex=sx+out*math.sin(a)*up; ey=sy+math.cos(a)*up
  f=math.radians(fa); wx=ex+out*math.sin(f)*fo; wy=ey+math.cos(f)*fo
  return (ex,ey),(wx,wy)
frames=[]
for name in SEQ:
  R1,R2,L1,L2,sw=POSES[name]; out=[]
  def put(l,x,y,z=5): out.append({'label':l,'x':round(x/W,4),'y':round(y/H,4),'z_index':z})
  for l in ['NOSE','RIGHT EYE','LEFT EYE','RIGHT EAR','LEFT EAR','NECK','RIGHT SHOULDER','LEFT SHOULDER']:
    x,y=kp[l]; put(l,x+sw,y,8)
  for l in ['RIGHT HIP','RIGHT KNEE','RIGHT LEG','LEFT HIP','LEFT KNEE','LEFT LEG']:
    x,y=kp[l]; put(l,x+(sw*0.5 if 'HIP' in l else 0),y,3)
  for side,u,fa in [('RIGHT',R1,R2),('LEFT',L1,L2)]:
    (ex,ey),(wx,wy)=arm(side,u,fa,sw); put(side+' ELBOW',ex,ey,12); put(side+' ARM',wx,wy,13)
  frames.append(out)
json.dump(frames,open('talk_front_kp.json','w'))
S=4;sheet=Image.new('RGBA',(W*S*len(frames),H*S),(40,40,60,255));d=ImageDraw.Draw(sheet)
bones=[('NECK','NOSE'),('RIGHT SHOULDER','RIGHT ELBOW'),('RIGHT ELBOW','RIGHT ARM'),('LEFT SHOULDER','LEFT ELBOW'),('LEFT ELBOW','LEFT ARM'),('RIGHT HIP','RIGHT KNEE'),('RIGHT KNEE','RIGHT LEG'),('LEFT HIP','LEFT KNEE'),('LEFT KNEE','LEFT LEG'),('NECK','RIGHT HIP'),('NECK','LEFT HIP'),('NECK','RIGHT SHOULDER'),('NECK','LEFT SHOULDER')]
for i,fr in enumerate(frames):
  p={k['label']:(k['x']*W*S+i*W*S,k['y']*H*S) for k in fr}
  for a,b in bones: d.line([p[a],p[b]],fill=(255,80,80) if 'RIGHT' in a+b else (80,160,255),width=3)
sheet.save('talk_front_skel.png'); print(len(frames))
