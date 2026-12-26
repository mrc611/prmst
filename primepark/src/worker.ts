import {clamp,turn} from './motion'
import * as T from 'three'
import {GLTFLoader,type GLTF} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import {clone} from 'three/addons/utils/SkeletonUtils.js'
import type {Worker} from './motion'
export function character(scene:T.Scene,local:boolean,model:GLTF,low:boolean){
  const root=new T.Group(),body=clone(model.scene)
  root.name=local?'fps-body':'peer-body'
  root.add(body);body.rotation.y=Math.PI
  scene.add(root)
  const mesh=body.getObjectByName('char1') as T.SkinnedMesh
  mesh.frustumCulled=false
  const base=mesh.material as T.MeshStandardMaterial
  if(low)mesh.material=new T.MeshLambertMaterial({map:base.map})
  const bone=(name:string)=>mesh.skeleton.getBoneByName(name)!
  const head=bone('Head'),hip=bone('Hips'),chest=bone('Spine')
  const mixer=new T.AnimationMixer(body)
  const play=(name:string)=>mixer.clipAction(T.AnimationClip.findByName(model.animations,name)!).play()
  const walk=play('walk'),run=play('run')
  // Blend opposite half strides at rest so neither foot stays in a walking pose.
  const still=mixer.clipAction(walk.getClip().clone()).play()
  const opposite=mixer.clipAction(walk.getClip().clone()).play()
  still.time=.04;opposite.time=.54
  const limbs=['Right','Left'].map((side,i)=>({
    side:i?1:-1,leg:bone(side+'UpLeg'),shin:bone(side+'Leg'),foot:bone(side+'Foot'),
    shoulder:bone(side+'Arm'),elbow:bone(side+'ForeArm'),hand:bone(side+'Hand')
  }))
  const adjustable=[hip,chest,head,...limbs.flatMap(l=>[l.leg,l.shin,l.shoulder,l.elbow,l.hand])]
  const rotations=adjustable.map(b=>b.quaternion.clone()),pelvis=hip.position.clone()
  const axis=new T.Vector3(),q=new T.Quaternion(),inverse=new T.Quaternion(),localAxis=new T.Vector3()
  let last=0,motion=0
  let facing=0,runBlend=0,sway=0,lastGaze=0,heel=0
  const up=new T.Vector3(0,1,0)
  return (w:Worker,see:boolean,time:number,first=false,heading=w.yaw)=>{
    const reset=!root.visible||!last||time-last>.33

    root.visible=w.active&&see
    const floor=0
    const offset=first?.232:0
    root.position.set(w.x+Math.sin(heading)*offset,floor,w.z+Math.cos(heading)*offset)
    root.rotation.set(0,heading,0)
    if(!root.visible)return
    const dt=Math.min(.14,Math.max(0,time-last));last=time
    const speed=Math.hypot(w.vx,w.vz)
    const backwards=w.vx*Math.sin(heading)+w.vz*Math.cos(heading)>.28
    const travel=turn(Math.atan2(-w.vx,-w.vz)+(backwards?Math.PI:0))
    const want=heading+clamp(turn(travel-heading),first?.47:1.18)*Math.min(1,speed/1.6)
    if(reset){facing=want;lastGaze=heading;sway=heel=0}
    const delta=turn(want-facing)
    const moving=speed>.18
    const stepTurn=clamp(delta,dt*(moving?6.9:3.65))
    if(moving||Math.abs(delta)>.36||first)facing=turn(facing+stepTurn*(1-Math.exp(-dt*42)))
    const gaze=clamp(turn(heading-facing),1.28)
    const rate=clamp(turn(heading-lastGaze)/Math.max(dt,.008),5)
    lastGaze=heading
    sway+=(clamp(rate*.028,.12)-sway)*(1-Math.exp(-dt*7))
    root.rotation.y=facing
    if(!moving&&Math.abs(delta)>.36)heel+=Math.abs(stepTurn)*2
    else heel*=Math.exp(-14*dt)
    motion+=(Math.min(1,speed/1.35)-motion)*(1-Math.exp(-dt*14))
    runBlend+=(clamp((speed-2.68)/2.82,1)-runBlend)*(1-Math.exp(-dt*9))
    const running=Math.max(0,runBlend)

    still.weight=opposite.weight=(1-motion)/2;walk.weight=motion*(1-running);run.weight=motion*running
    const phase=w.stride*3.93
    walk.time=((phase/(2*Math.PI)*(backwards?-1:1))%1+1)%1*walk.getClip().duration
    run.time=walk.time/walk.getClip().duration*run.getClip().duration
    adjustable.forEach((b,i)=>b.quaternion.copy(rotations[i]))
    hip.position.copy(pelvis)
    mixer.update(0)
    adjustable.forEach((b,i)=>rotations[i].copy(b.quaternion))
    pelvis.copy(hip.position)
    // Keep locomotion in place. The server, not animation root motion, owns travel.
    hip.position.x=T.MathUtils.clamp(hip.position.x,-3.5,3.5)
    hip.position.z=T.MathUtils.clamp(hip.position.z,-3.5,3.5)
    hip.position.y-=2.55*(1-motion)
    head.scale.setScalar(first?.0001:1)
    const ease=(1-motion)
    hip.position.y+=.42*ease*Math.sin(time*1.7)
    hip.position.x+=1.08*ease*Math.sin(time*.85)
    const torso=clamp(gaze*.58-sway,.69)
    chest.quaternion.premultiply(q.setFromAxisAngle(up,torso))
    head.quaternion.premultiply(q.setFromAxisAngle(up,clamp(gaze-torso,.72)))
    chest.rotateZ(sway*(.24+.65*motion))
    chest.rotateX(.072*running-.022*ease)
    chest.rotateX(.012*Math.sin(time*1.86)*(1-motion))
    axis.set(1,0,0).applyQuaternion(body.getWorldQuaternion(q))
    for(const limb of limbs){
      // Flex about the character's lateral axis even when the two arms have
      // different bind-space orientations.
      const flex=(b:T.Object3D,v:number)=>{
        inverse.copy(b.parent!.getWorldQuaternion(q)).invert()
        b.quaternion.premultiply(q.setFromAxisAngle(localAxis.copy(axis).applyQuaternion(inverse),v))
      }
      if(heel>.004){
        const lift=Math.max(0,limb.side*Math.sin(heel*4))*.24*ease
        flex(limb.leg,-lift);flex(limb.shin,lift*1.52)
      }
      flex(limb.shoulder,(.037*Math.sin(1.3*time+limb.side)+.045*limb.side)*ease)
      if(first){
        flex(limb.shoulder,-.24*(1-.6*motion))
        flex(limb.elbow,-.52*(1-.56*motion))
      }
      limb.hand.rotateZ(.045*limb.side*Math.sin(phase)*motion)
    }
  }
}
