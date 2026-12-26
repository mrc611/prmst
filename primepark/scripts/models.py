"""Convert the supplied metre/Y-up USDZs and GLB into meshopt GLBs, keeping machine cycles."""
from pathlib import Path
from pxr import Usd, UsdGeom, Gf
from PIL import Image
import struct, json, io, sys, tempfile, subprocess
import numpy as np

src=Path(sys.argv[1])
packer=sys.argv[2]
out=Path('public/models')

def pack(doc, data, name):
    if '--preview' in sys.argv:
        doc.pop('animations',None)
        for key in ('textures','samplers','images'):doc.pop(key,None)
        for m in doc['materials']:
            for obj in (m,m['pbrMetallicRoughness']):
                for k in list(obj):
                    if k.endswith('Texture'):del obj[k]
    doc['buffers']=[{'byteLength':len(data)}]
    js=json.dumps(doc,separators=(',',':')).encode()
    js+=b' '*(-len(js)%4)
    with tempfile.TemporaryDirectory() as folder:
        path=Path(folder)/'model.glb'
        path.write_bytes(struct.pack('<4s4I',b'glTF',2,len(js)+len(data)+28,len(js),0x4e4f534a)+js+struct.pack('<I4s',len(data),b'BIN\0')+data)
        if '--preview' in sys.argv:
            subprocess.run([packer,'-i',path,'-o',out/(name+'-low.glb'),'-cc','-vp','15','-si','0.22','-sa','-v'],check=True)
            return
        subprocess.run([packer,'-i',path,'-o',out/(name+'.glb'),'-cc','-vp','16','-vn','12','-vtf','-af','30','-v'],check=True)

def pro():
    raw=(src/'VMC1160_Pro(2).glb').read_bytes()
    size=struct.unpack_from('<I',raw,12)[0]
    doc=json.loads(raw[20:20+size])
    original=raw[28+size:]
    images={a['bufferView']:a for a in doc['images']}
    data=bytearray()
    for i,v in enumerate(doc['bufferViews']):
        start=v.get('byteOffset',0)
        chunk=original[start:start+v['byteLength']]
        if i in images:
            im=Image.open(io.BytesIO(chunk))
            if 'A' not in im.getbands() or im.getchannel('A').getextrema()==(255,255):
                f=io.BytesIO()
                im.convert('RGB').save(f,format='JPEG',quality=90,subsampling=0)
                if len(f.getvalue())<len(chunk):
                    images[i]['mimeType']='image/jpeg'
                    chunk=f.getvalue()
        v.update(byteOffset=len(data),byteLength=len(chunk))
        data.extend(chunk);data.extend(b'\0'*(-len(data)%4))
    pack(doc,data,'pro')

def usd(file,name):
    st=Usd.Stage.Open(str(src/file))
    assert UsdGeom.GetStageMetersPerUnit(st)==1 and UsdGeom.GetStageUpAxis(st)=='Y'
    data=bytearray()
    d=dict(asset={'version':'2.0'},scene=0,scenes=[{'nodes':[0]}],nodes=[],bufferViews=[],accessors=[],meshes=[],materials=[])
    def array(a,kind,integer=False):
        a=np.asarray(a,dtype='<u4' if integer else '<f4')
        v=len(d['bufferViews'])
        d['bufferViews'].append(dict(buffer=0,byteOffset=len(data),byteLength=a.nbytes))
        data.extend(a.tobytes())
        d['accessors'].append(dict(bufferView=v,componentType=5125 if integer else 5126,count=len(a),type=kind,
              min=np.atleast_1d(a.min(axis=0)).tolist(),max=np.atleast_1d(a.max(axis=0)).tolist()))
        return v
    materials={}
    for p in st.Traverse():
        if p.GetTypeName()!='Material':continue
        sh=next(c for c in p.GetChildren() if c.GetTypeName()=='Shader')
        def val(k,fallback):
            v=sh.GetAttribute('inputs:'+k)
            return v.Get() if v and v.Get()!=None else fallback
        alpha=val('opacity',1)
        rgb=list(val('diffuseColor',[.5]*3))
        materials[str(p.GetPath())]=len(d['materials'])
        m=dict(name=p.GetName(),pbrMetallicRoughness=dict(baseColorFactor=rgb+[alpha],metallicFactor=val('metallic',.1),roughnessFactor=val('roughness',.45)),
               emissiveFactor=np.clip(val('emissiveColor',[0]*3),0,1).tolist())
        if alpha<1:m.update(alphaMode='BLEND',doubleSided=True)
        d['materials'].append(m)
    anim=dict(name='Цикл',channels=[],samplers=[])
    start=st.GetStartTimeCode()
    def visit(p):
        i=len(d['nodes'])
        node=dict(name=p.GetName());d['nodes'].append(node)
        xf=UsdGeom.Xformable(p)
        def trs(t):
            tr=Gf.Transform(xf.GetLocalTransformation(t))
            q=tr.GetRotation().GetQuat()
            return [list(tr.GetTranslation()),[*q.GetImaginary(),q.GetReal()],list(tr.GetScale())]
        paths=['translation','rotation','scale']
        node.update(zip(paths,trs(start)))
        times=xf.GetTimeSamples()
        if len(times)>1 and '--preview' not in sys.argv:
            # Rotating chucks may turn several times between authored keys.
            times=np.arange(start,st.GetEndTimeCode()+1)
            samples=[trs(float(t)) for t in times]
            for j,path in enumerate(paths):
                a=np.array([s[j] for s in samples])
                if np.max(np.abs(a-a[0]))<1e-7:continue
                if j==1:
                    for k in range(1,len(a)):
                        if np.dot(a[k],a[k-1])<0:a[k]*=-1
                anim['channels'].append(dict(sampler=len(anim['samplers']),target=dict(node=i,path=path)))
                anim['samplers'].append(dict(input=array((times-start)/st.GetTimeCodesPerSecond(),'SCALAR'),output=array(a,'VEC4' if j==1 else 'VEC3')))
        if p.IsA(UsdGeom.Mesh):
            mesh=UsdGeom.Mesh(p)
            counts=np.asarray(mesh.GetFaceVertexCountsAttr().Get())
            ids=np.asarray(mesh.GetFaceVertexIndicesAttr().Get())
            pts=np.asarray(mesh.GetPointsAttr().Get())
            normals=np.asarray(mesh.GetNormalsAttr().Get())
            if mesh.GetNormalsInterpolation()=='faceVarying':
                pts=pts[ids];ids=np.arange(len(ids))
            assert len(pts)==len(normals)
            if counts.max()>3:
                first=np.repeat(np.cumsum(counts)-counts,counts-2)
                b=np.arange(len(first))+np.repeat(np.arange(len(counts))*2,counts-2)+1
                ids=ids[np.stack([first,b,b+1],axis=1)].reshape(-1)
            material=materials[str(p.GetRelationship('material:binding').GetTargets()[0])]
            node['mesh']=len(d['meshes'])
            d['meshes'].append({'primitives':[dict(attributes=dict(POSITION=array(pts,'VEC3'),NORMAL=array(normals,'VEC3')),indices=array(ids,'SCALAR',True),material=material)]})
        kids=[visit(c) for c in p.GetChildren() if c.IsA(UsdGeom.Xformable)]
        if kids:node['children']=kids
        return i
    visit(st.GetDefaultPrim())
    d['animations']=[anim]
    pack(d,data,name)

pro()
usd('TurnY_Rev3.usdz','turn')
usd('VMC1160_ATC(2).usdz','atc')
