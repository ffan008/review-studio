// Original vector landscape rendered into the synthetic test clip. No fonts or assets are fetched.
export function drawScene() {
  const c=document.createElement('canvas'), w=720,h=1280
  c.width=w;c.height=h
  const g=c.getContext('2d')
  let seed=8421
  function random() { seed=seed*16807%2147483647;return seed/2147483647 }
  function gradient(top,bottom,stops) {
    const fill=g.createLinearGradient(0,top,0,bottom)
    for(const [p,color] of stops) fill.addColorStop(p,color)
    g.fillStyle=fill;g.fillRect(0,top,w,bottom-top)
  }
  function path(d,color) { g.fillStyle=color;g.fill(new Path2D(d)) }
  function circle(x,y,r,color) { g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill() }
  gradient(0,760,[[0,'#102b53'],[.35,'#46668a'],[.64,'#d98884'],[.86,'#ffbe7b'],[1,'#ffdf92']])
  for(let i=0;i<240;i++) circle(random()*w,random()*470,.35+random()*1.3,'#f6f2dca6')
  const halo=g.createRadialGradient(463,551,40,463,551,278)
  halo.addColorStop(0,'#fff1a9cc');halo.addColorStop(1,'#ff735400')
  g.fillStyle=halo;g.fillRect(0,240,w,500)
  circle(463,551,106,'#ffe69c')
  for(let i=0;i<22;i++){
    const x=random()*w,y=390+random()*200
    g.fillStyle='#ffdab730'
    g.beginPath();g.ellipse(x,y,40+random()*140,1+random()*4,0,0,Math.PI*2);g.fill()
  }
  function ridge(y,amp,freq,offset,color) {
    g.beginPath();g.moveTo(0,758)
    for(let x=0;x<=w;x+=2){
      const wave=Math.sin(x/freq+offset)+.43*Math.cos(x/43+offset)+.15*Math.sin(x/19)+.06*Math.sin(x/7)
      g.lineTo(x,y+amp*wave+random()*3)
    }
    g.lineTo(w,758);g.closePath();g.fillStyle=color;g.fill()
  }
  ridge(597,51,97,3.95,'#ac6672')
  ridge(640,37,86,1.8,'#784c68')
  ridge(680,33,110,4.42,'#453e60')
  gradient(735,h,[[0,'#eaa37c'],[.17,'#866686'],[.42,'#364a70'],[.8,'#162f4c'],[1,'#081c31']])
  for(let i=0;i<3500;i++){
    const y=735+random()*540,x=random()*720
    const light=Math.abs(x-465)<(10+random()*105)*(1-(y-735)/690)
    g.fillStyle=light?'#ffda8880':random()>.5?'#ffe0ca25':'#232f4f33'
    g.fillRect(x,y,random()*(light?34:64),random()*2.2+.3)
  }
  function pine(x,y,s,color) {
    g.save();g.translate(x,y);g.scale(s,s)
    path('M0 -100L10 -62L6 -64L16 -38L11 -41L23 -9L3 -12L3 0L-3 0L-3 -12L-23 -9L-11 -41L-16 -38L-6 -64L-10 -62Z',color)
    g.restore()
  }
  function headland(x0,x1,base,rise,color,count) {
    const height=t=>base-rise*Math.pow(1-t,1.35)+7*Math.sin(16*t)
    g.beginPath();g.moveTo(x0,base+12)
    for(let i=0;i<=100;i++) g.lineTo(x0+(x1-x0)*i/100,height(i/100))
    g.lineTo(x1,base+12);g.fillStyle=color;g.fill()
    for(let i=0;i<count;i++){
      const t=random()
      pine(x0+(x1-x0)*t,height(t)+3,(1-t)*(.1+random()*.55)+.07,color)
    }
  }
  headland(720,487,737,94,'#253c54',65)
  headland(0,366,752,189,'#16344d',100)
  headland(0,250,808,160,'#102944',80)
  headland(720,558,875,104,'#112941',70)
  for(let i=0;i<5;i++){
    const x=184+i*40,y=425+Math.sin(i*1.6)*21
    g.strokeStyle='#352e48';g.lineWidth=3
    g.beginPath();g.moveTo(x-12,y-6);g.quadraticCurveTo(x-5,y-7,x,y)
    g.quadraticCurveTo(x+4,y-8,x+12,y-7);g.stroke()
  }
  path('M388 895L503 895L484 910L407 910Z','#132539')
  path('M446 764L446 888L393 888Z','#ffe2a4')
  path('M451 794L451 888L488 888Z','#ff9266')
  g.fillStyle='#172638';g.fillRect(447,759,3,140)
  for(let i=0;i<35;i++) {g.fillStyle='#f9b28860';g.fillRect(416+random()*54,916+random()*75,random()*23,1.7)}
  path('M0 1090Q95 1123 169 1150L330 1214L480 1145L720 1055V1280H0Z','#0c2136')
  for(let i=0;i<110;i++){
    const x=random()*w
    pine(x,1220+random()*130,Math.abs(x-360)/360*(1+random()*3)+.3,'#091d2e')
  }
  function type(t,y,font,space,color) {
    g.fillStyle=color;g.font=font;g.textAlign='center';g.letterSpacing=space+'px'
    g.fillText(t,360+space/2,y)
  }
  type('STILLWATER     /     01',105,'500 19px sans-serif',5,'#fff3d8')
  type('暮色航线',256,'600 77px serif',15,'#fff4d9')
  type('THE LAST LIGHT',310,'500 21px sans-serif',9,'#ffedce')
  g.fillStyle='#fce3b2';g.fillRect(330,349,60,2)
  type('沿着最后一束光，驶向远方。',1093,'500 28px sans-serif',3,'#fff7e5')
  type('A   F I L M   S T U D Y',1205,'500 14px sans-serif',4,'#dcc698')
  return c.toDataURL('image/png').split(',')[1]
}
