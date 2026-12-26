import {randomSource} from './sceneryFloor'
export function wearSlabs(ctx:CanvasRenderingContext2D){
  const rand=randomSource(4325)
  ctx.save()
  ctx.globalCompositeOperation='multiply'
  // Interrupted, rubbed tyre paths, repeated turns and oil spotting around the bays.
  for(const site of [-8,-4,0,5,9]){
    for(let i=0;i<8;i++){
      const bend=(rand()-.55)*6
      for(const side of [-.56,.56]){
        const x=site+side+(rand()-.5)*.43
        for(let j=0;j<7;j++){
          const u=x+j*.025
          ctx.beginPath();ctx.moveTo(u,-5+rand()*2)
          ctx.bezierCurveTo(u,-1.8,u+bend*.4,2,u+bend,4+rand()*2)
          ctx.strokeStyle='#392e28';ctx.lineWidth=.018+rand()*.032;ctx.globalAlpha=.022+rand()*.075;ctx.stroke()
        }
      }
    }
  }
  for(let i=0;i<180;i++){
    const x=rand()*31-15.5,z=rand()*24-9
    const size=.025+rand()**4*.44
    for(let j=0;j<32;j++){
      const a=rand()*6.28,r=rand()**2*size*2
      ctx.fillStyle=j%6?'#403730':'#897650'
      ctx.globalAlpha=.03+rand()*.16
      ctx.beginPath();ctx.arc(x+Math.cos(a)*r,z+Math.sin(a)*r,.005+size*rand()**4*.95,0,6.29);ctx.fill()
    }
  }
  function crack(x:number,z:number,a:number,n:number){
    ctx.beginPath();ctx.moveTo(x,z)
    for(let i=0;i<n;i++){
      a+=(rand()-.5)*1.45;x+=Math.cos(a)*rand()*.17;z+=Math.sin(a)*rand()*.17
      ctx.lineTo(x,z)
    }
    ctx.lineWidth=.005+rand()*.018;ctx.globalAlpha=.24+rand()*.34;ctx.strokeStyle='#271f1a';ctx.stroke()
  }
  for(let i=0;i<175;i++)crack(Math.round(rand()*6-3)*4.5,rand()*28-11,rand()*6.28,7+rand()*22)
  ctx.restore()
}
