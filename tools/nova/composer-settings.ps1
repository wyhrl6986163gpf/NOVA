# Scoped to the desktop conversation. Do not type text or send global keyboard input.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices;
public static class NovaMenu {
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint m,int k,int p);
 public static bool Step(IntPtr h,bool right){
   if(GetForegroundWindow()!=h)return false;
   int k=right?39:37,scan=right?0x14d0001:0x14b0001;
   return PostMessage(h,256,k,scan) && PostMessage(h,257,k,scan|unchecked((int)0xc0000000));
 }
}'
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:NOVA_PICK))|ConvertFrom-Json
$types=[System.Windows.Automation.ControlType]
$invoke=[System.Windows.Automation.InvokePattern]::Pattern
function Find-NovaControls($parent,$kind){
  $condition=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty,$kind)
  $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition)
}
function Get-NovaSlug([string]$label){$label.Trim().ToLowerInvariant() -replace '\s+','-'}
function Assert-NovaThread {
 if(!$doc.Current.Name.Equals($p.title) -or $button.Current.IsOffscreen -or !$button.Current.IsEnabled){throw 'changed'}
}
function Get-NovaState {
 Assert-NovaThread
 if($button.Current.Name.Trim() -notmatch '^(GPT-[\w. -]+?)\s+([^\s]+)$'){throw 'unknown'}
 $model=Get-NovaSlug $Matches[1]
 $index=$levels.IndexOf($Matches[2])
 if($index -lt 0){throw 'unknown'}
 return @{model=$model;index=$index}
}
function Open-NovaMenu {
 Assert-NovaThread
 if($toggle.Current.ExpandCollapseState -eq 'Collapsed'){$toggle.Expand();Start-Sleep -Milliseconds 300}
 $menus=@(Find-NovaControls $app $types::Menu)
 if($menus.Count -ne 1){throw 'menu'}
 return $menus[0]
}
$levels=@('低','中','高','极高','最大','超高','持续')
$ids=@('low','medium','high','xhigh','max','ultra','persistent')
$target=$ids.IndexOf($p.effort)
$result='unavailable'
$opened=$false
try{
 if($target -lt 0 -or !$p.title){throw 'target'}
 $windows=@(Get-Process -Name ChatGPT,Codex -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne [IntPtr]::Zero -and $_.Path -match '\\WindowsApps\\OpenAI\.Codex_[^\\]+\\app\\(ChatGPT|Codex)\.exe$'})
 if($windows.Count -ne 1){throw 'window'}
 $handle=$windows[0].MainWindowHandle
 $app=[System.Windows.Automation.AutomationElement]::FromHandle($handle)
 for($t=0;$t -lt 3;$t++){
   $docs=@(Find-NovaControls $app $types::Document | Where-Object {$_.Current.Name.Equals($p.title)})
   if($docs.Count){break}
   Start-Sleep -Milliseconds 300
 }
 if($docs.Count -eq 0){
    if(!$p.navigate){$result='hidden';throw 'hidden'}
    if($p.threadId -notmatch '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'){throw 'invalid'}
    # Only navigate after the paired user explicitly chose this desktop action.
    Start-Process -FilePath ('codex://threads/'+$p.threadId) -WindowStyle Normal
    for($t=0;$t -lt 12;$t++){
      Start-Sleep -Milliseconds 300
      $docs=@(Find-NovaControls $app $types::Document | Where-Object {$_.Current.Name.Equals($p.title)})
      if($docs.Count){break}
    }
 }
 if($docs.Count -ne 1){throw 'thread'}
 $doc=$docs[0]
 $buttons=@(Find-NovaControls $doc $types::Button | Where-Object {$_.Current.Name -match '^GPT-' -and $_.Current.ClassName -match 'token-button-composer'})
 if($buttons.Count -ne 1){throw 'composer'}
 $button=$buttons[0]
 $state=Get-NovaState
 if($state.model -ne $p.original -or $ids[$state.index] -ne $p.before){throw 'stale'}
 $toggle=$button.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
 if($toggle.Current.ExpandCollapseState -ne 'Collapsed'){throw 'busy'}
 $opened=$true
 $menu=Open-NovaMenu
 if($p.model -ne $state.model){
   $select=@(Find-NovaControls $menu $types::MenuItem |Where-Object {$_.Current.Name -eq '选择模型'})
   if($select.Count -ne 1){throw 'model'}
   $select[0].GetCurrentPattern($invoke).Invoke()
   Start-Sleep -Milliseconds 320
   $menu=Open-NovaMenu
   $radio=@(Find-NovaControls $menu $types::RadioButton |Where-Object {(Get-NovaSlug $_.Current.Name) -eq $p.model -and $_.Current.IsEnabled})
   if($radio.Count -ne 1){throw 'not available'}
   Assert-NovaThread
   $result='unconfirmed'
   $radio[0].GetCurrentPattern($invoke).Invoke()
   Start-Sleep -Milliseconds 500
   $state=Get-NovaState
 }
 for($i=0;$i -lt 7;$i++){
   if($state.model -ne $p.model){throw 'unconfirmed'}
   if($state.index -eq $target){$result='ok';break}
   $menu=Open-NovaMenu
   $items=@(Find-NovaControls $menu $types::MenuItem|Where-Object {$_.Current.Name -eq '强度'})
   if($items.Count -ne 1){throw 'effort'}
   $item=$items[0]
   $item.SetFocus()
   Start-Sleep -Milliseconds 80
   Assert-NovaThread
   if(!$item.Current.HasKeyboardFocus -or $toggle.Current.ExpandCollapseState -ne 'Expanded'){throw 'focus'}
   $result='unconfirmed'
   if(![NovaMenu]::Step($handle,($target -gt $state.index))){throw 'background'}
   Start-Sleep -Milliseconds 400
   $next=Get-NovaState
   if([math]::Abs($target-$next.index) -ge [math]::Abs($target-$state.index)){throw 'unsupported'}
   $state=$next
 }
} catch {
 # Never output UI data.
} finally {
 if($opened -and $toggle.Current.ExpandCollapseState -eq 'Expanded'){$toggle.Collapse()}
}
$result
