import {clamp,turn,fallPose,type Actor} from './motion'

export class Spring{
  x=0
  v=0
  reset(){this.x=this.v=0}
  update(target:number,hz:number,damping:number,dt:number){
    // Exact solution for a damped spring with a constant target over dt.
    const k=hz*2*Math.PI,b=damping*k,w=Math.sqrt(k*k-b*b)
    const x=this.x-target,s=Math.sin(w*dt)/w,c=Math.cos(w*dt),e=Math.exp(-b*dt)
    this.x=target+e*(x*c+(this.v+b*x)*s)
    this.v=e*(this.v*c-(b*this.v+k*k*x)*s)
    return this.x
  }
}
export class BodyCamera{
  private seat=new Spring()
  private shoulder=new Spring()
  private tilt=new Spring()
  private bounce=new Spring()
  private sway=new Spring()
  private twist=new Spring()
  private lastHeading=0
  private lastPitch=0
  private target=''
  private forward=0
  private pace=0
  private strike=0
  private hit=0
  private terrain=0
  private offset=0
  private previousFall=0
  private phase=0
  constructor(public enabled=true){}
  sample({w,c}:Actor,heading:number,pitch:number,ground:number,seconds:number,delta:number){
    const key=w.room+'/'+w.driving,dt=Math.min(.083,Math.max(.001,delta))
    const vx=w.vx,vz=w.vz,s=Math.sin(heading),co=Math.cos(heading)
    const along=-(vx*s+vz*co),side=vx*co-vz*s
    const speed=w.driving?Math.abs(c.speed):Math.hypot(vx,vz)
    const phase=w.stride*3.93,step=Math.floor(phase/Math.PI+.06)
    const fall=fallPose(w)
    if(this.target!==key||delta>.23){
      this.target=key;this.lastHeading=heading;this.lastPitch=pitch
      this.terrain=ground;this.offset=0;this.forward=along;this.strike=step
      this.pace=0;this.hit=0;this.previousFall=fall
      this.seat.reset();this.shoulder.reset();this.tilt.reset();this.bounce.reset();this.sway.reset();this.twist.reset()
    }
    const yawStep=turn(heading-this.lastHeading),pitchStep=pitch-this.lastPitch
    this.lastHeading=heading;this.lastPitch=pitch
    this.twist.x=clamp(this.twist.x-yawStep*.36,.124)
    this.tilt.x=clamp(this.tilt.x-pitchStep*.15,.073)
    const twist=this.twist.update(0,4.3,.78,dt)
    const accel=clamp((along-this.forward)/dt,18);this.forward=along
    this.pace+=(Math.min(1,speed/2.25)-this.pace)*(1-Math.exp(-dt*12))
    const stride=this.pace*(1-fall),run=Math.max(0,Math.min(1,(speed-2.8)/2.9))
    if(w.driving){
      if(c.impact>this.hit+.09){
        this.tilt.v-=c.impact*2.6;this.bounce.v+=c.impact*1.3;this.seat.v-=c.impact*1.6
      }
      this.phase+=speed*dt
    }else{
      if(step!==this.strike){
        const left=step%2?1:-1
        this.bounce.v-=(.21+.38*run)*stride
        this.sway.v+=left*(.13+.26*run)*stride
        this.tilt.v-=(.085+.22*run)*stride
      }
      if(this.previousFall<.91&&fall>=.91){this.bounce.v=-1.72;this.tilt.v=1.9}
    }
    this.hit=c.impact;this.strike=step;this.previousFall=fall
    this.offset=clamp(this.offset+this.terrain-ground,.095)*Math.exp(-dt*14);this.terrain=ground
    const turnRate=clamp(yawStep/dt,5)
    const breathe=Math.sin(seconds*1.79+.42*Math.sin(.72*seconds))
    const gait=Math.sin(phase)*stride,beat=Math.cos(phase*2)*stride
    const chassis=stride*(Math.sin(this.phase*2.31)+.45*Math.sin(this.phase*4.14))
    const height=this.bounce.update(w.driving?chassis*.006:
      -beat*(.024+.022*run)+breathe*.004,5.7,.46,dt)
    const tilt=this.tilt.update(w.driving?-c.pitch*.34:
      -.0016*accel+.009*beat+.003*breathe-.035*run,4.75,.57,dt)
    const roll=this.sway.update(w.driving?-c.roll*.21-.004*turnRate:
      .007*turnRate-.008*side+gait*(.021+.019*run),3.95,.64,dt)
    const surge=this.seat.update(w.driving?clamp(c.pitch*.83,.05):0,2.1,.61,dt)
    const lateral=this.shoulder.update(w.driving?clamp(-c.roll*.48,.047):0,1.92,.65,dt)
    const strength=this.enabled?1:0
    return {
      dy:strength*clamp(height+(w.driving?0:this.offset-.082*(1-fall)),.19),
      dz:strength*clamp(surge,.078),
      dx:strength*(w.driving?clamp(lateral,.054):.033*gait+.067*twist),
      pitch:strength*clamp(tilt,.085),roll:strength*clamp(roll,.099),
      yaw:strength*(.39*twist+(w.driving?0:.008*gait)),
      torso:heading+twist*strength,
      fov:strength*(w.driving?Math.min(5,speed*.17):7+run*4)
    }
  }
}
