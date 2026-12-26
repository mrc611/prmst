export const machines = [
  {id:'turn', name:'TurnY', subtitle:'Токарный центр с осью Y', x:-7, z:-3, width:2.91, depth:1.90, height:1.98, product:''},
  {id:'pro', name:'VMC 1160 Pro', subtitle:'Вертикальный обрабатывающий центр', x:0, z:-3, width:3.8, depth:3.72, height:3.18, product:'ps-004-01'},
  {id:'atc', name:'VMC 1160 ATC', subtitle:'Автоматическая смена инструмента', x:7, z:-3, width:3.8, depth:3.72, height:3.18, product:'ps-004-01'},
]
type Item = {id:string; name:string; specs: Record<string,string>}
const catalog=new Map<string,Item>()
export async function loadCatalog(){
  const r=await fetch('/store/catalog.json')
  if(!r.ok) return
  const {items}=await r.json() as {items:Item[]}
  for(const item of items) if(machines.some(m=>m.product===item.id)) catalog.set(item.id,item)
}
export function product(i:number){
  const m=machines[i], item=catalog.get(m.product)
  const facts=Object.entries(item?.specs||{}).filter(([key])=>/размер стола|нагрузка на стол|частота вращения шпинделя|ход по оси/i.test(key))
  return {facts,link:'/store/#'+(m.product?'product/'+m.product:'catalog/turn'),title:m.product?'VMC 1160 в каталоге':'Токарные станки'}
}
