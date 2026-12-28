import type { Ask } from './Confirmation'
import {Browser} from '@capacitor/browser'
export function useNovaUpdate(_enabled:boolean,_ask:Ask){
 return {available:false,banner:null,panel:<><h4>社区预览版</h4><div className="group"><button onClick={()=>void Browser.open({url:'https://github.com/wyhrl6986163gpf/NOVA/releases'})}>查看 GitHub 发布页<span>手动更新</span></button></div></>}
}
