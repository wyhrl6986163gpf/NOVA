import { createRoot } from 'react-dom/client'
import { Nova } from '../nova/Nova'
import { applyNativeSafeArea } from './native'
import { ensureNativeBackListener } from './nativeBack'
import '../nova/nova.css'

void applyNativeSafeArea('dark')
void ensureNativeBackListener()
createRoot(document.getElementById('root')!).render(<Nova />)
