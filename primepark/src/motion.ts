export type Pose={x:number;z:number;yaw:number}
export type Worker=Pose & {room:number;active:boolean;driving:boolean;mask:boolean;held:null;vx:number;vz:number;stride:number;fall:number;side:number}
export type Car=Pose & {speed:number;steer:number;impact:number;roll:number;lateral:number;spin:number;pitch:number;steerRate:number;drive:number;pitchRate:number;rollRate:number}
export type Actor={id:number;w:Worker;c:Car;trip:number}
export const clamp=(n:number,v=1)=>Math.min(v,Math.max(-v,n))
export const turn=(d:number)=>Math.atan2(Math.sin(d),Math.cos(d))
export function actor(id:number,w:Pose,c:Pose):Actor{
  return {id,w:{...w,room:0,active:true,driving:false,mask:false,held:null,vx:0,vz:0,stride:0,fall:0,side:1},
    c:{...c,speed:0,steer:0,impact:0,roll:0,lateral:0,spin:0,pitch:0,steerRate:0,drive:0,pitchRate:0,rollRate:0},trip:90+Math.random()*240}
}
export function fallPose(w:Worker){
  const t=2.35-w.fall
  const smooth=(n:number)=>{const a=Math.max(0,Math.min(1,n));return a*a*(3-2*a)}
  return smooth(t/.52)*(1-smooth((t-1.12)/1.23))
}
