using System;
using System.Text;
using System.Linq;
using System.Diagnostics;
using System.Threading;
using System.Security.Cryptography.X509Certificates;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using A=Accessibility.IAccessible;
using System.Runtime.InteropServices;
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("6d5140c1-7436-11ce-8034-00aa006009fa")]
public interface IAccessibleServices {
 [PreserveSig]int QueryService(ref Guid service,ref Guid iid,out IntPtr result);
}

[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("E89F726E-C4F4-4c19-BB19-B647D7FA8478")]
public interface IAccessibleTwo {
 void _VtblGap1_38();
 [PreserveSig] int UniqueID(out int id);
 void _VtblGap2_3();
 [PreserveSig] int Attributes([MarshalAs(UnmanagedType.BStr)]out string attributes);
}

public static class WorkBuddyBridge {
 delegate bool CB(IntPtr h,IntPtr p);
 [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr h,CB cb,IntPtr p);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,System.Text.StringBuilder b,int n);
 public static IntPtr Render(IntPtr w){
 IntPtr r=IntPtr.Zero;
 EnumChildWindows(w,delegate(IntPtr h,IntPtr p){var b=new System.Text.StringBuilder(256);GetClassName(h,b,256);if(b.ToString()=="Chrome_RenderWidgetHostHWND")r=h;return true;},IntPtr.Zero);return r;
 }

 static IntPtr win;
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]static extern IntPtr GetAncestor(IntPtr h,int flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern bool PostMessage(IntPtr h,uint m,IntPtr c,IntPtr lp);

 [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr hwnd,uint objectId,ref Guid iid,[MarshalAs(UnmanagedType.Interface)] out object result);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h,int command);
 [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(int flags,bool inherit,int access);
 [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr desktop,int index,StringBuilder name,int size,out int needed);
 [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd,out int pid);
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
 class FileInfoTrust {
  public int size=Marshal.SizeOf(typeof(FileInfoTrust));
  public string path;public IntPtr file=IntPtr.Zero,subject=IntPtr.Zero;
 }
 [StructLayout(LayoutKind.Sequential)]
 class Trust {
  public int size=Marshal.SizeOf(typeof(Trust));
  public IntPtr policy=IntPtr.Zero,sip=IntPtr.Zero;
  public int ui=2,revocation=0,choice=1;
  public IntPtr info;
  public int action=0;
  public IntPtr state=IntPtr.Zero,url=IntPtr.Zero;
  public int flags=0x1000,context=0;
 }
 [DllImport("wintrust.dll")]static extern int WinVerifyTrust(IntPtr hwnd,ref Guid id,[In]Trust data);
 static void Signed(string path){
    Guid id=new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
    var file=new FileInfoTrust{path=path};
    var data=new Trust{info=Marshal.AllocHGlobal(file.size)};
    try{
     Marshal.StructureToPtr(file,data.info,false);
     Check(WinVerifyTrust(new IntPtr(-1),ref id,data)==0,"WorkBuddy 签名验证失败");
     using(var cert=new X509Certificate2(X509Certificate.CreateFromSignedFile(path)))
      Check(cert.GetNameInfo(X509NameType.SimpleName,false)=="Tencent Technology (Shenzhen) Company Limited","请安装腾讯官方 WorkBuddy");
    }finally{Marshal.DestroyStructure(data.info,typeof(FileInfoTrust));Marshal.FreeHGlobal(data.info);}
 }
 class Problem:Exception{public Problem(string m):base(m){}}
 static void Check(bool ok,string reason){if(!ok)throw new Problem(reason);}
 static int pid;
 static IntPtr render;
 static Guid ia=typeof(A).GUID,ia2=typeof(IAccessibleTwo).GUID;
 static void Guard(){
   int process;
   IntPtr d=OpenInputDesktop(0,false,1);
   var name=new StringBuilder(128);int needed;
   try{Check(d!=IntPtr.Zero&&GetUserObjectInformation(d,2,name,256,out needed)&&name.ToString()=="Default","请先解锁电脑桌面，再使用 WorkBuddy");}
   finally{if(d!=IntPtr.Zero)CloseDesktop(d);}
   Check(GetWindowThreadProcessId(win,out process)!=0&&process==pid&&GetAncestor(render,2)==win,changed);
 }
 static void Connect(bool activate){
   var apps=Process.GetProcessesByName("WorkBuddy-app").Where(p=>p.SessionId==Process.GetCurrentProcess().SessionId&&p.MainWindowHandle!=IntPtr.Zero).ToArray();
   Check(apps.Length==1,"请在电脑打开 WorkBuddy 主窗口并登录");
   var app=apps[0];pid=app.Id;win=app.MainWindowHandle;
   Signed(app.MainModule.FileName);
   if(activate&&IsIconic(win))ShowWindowAsync(win,9);
   for(int i=0;i<10;i++){render=Render(win);if(render!=IntPtr.Zero)break;Thread.Sleep(60);}
   Check(render!=IntPtr.Zero,"请在电脑打开 WorkBuddy 主窗口后重试");
   Guard();
   object obj;
   AccessibleObjectFromWindow(render,0xfffffffc,ref ia,out obj);
   var service=obj as IAccessibleServices;
   Check(service!=null,unavailable);
   IntPtr ptr;
   service.QueryService(ref ia,ref ia2,out ptr);
   if(ptr!=IntPtr.Zero)Marshal.Release(ptr);
 }
 const string changed="WorkBuddy 当前任务已变化，请返回列表重新打开";
 const string unavailable="请在电脑登录 WorkBuddy，展开任务侧栏并关闭弹窗后重试";
 const string draft="电脑上有未发草稿或附件，请先在 WorkBuddy 中处理";
 const string uncertain="未能核实发送结果，请先重新打开任务查看，避免重复发送";
 const string busy="WorkBuddy 正在处理，请稍后再试。权限确认需在电脑完成";
 class Node{
   public A acc;
   public string css="",key;
   public int role;
   public string Name{get{return acc.get_accName(0)??"";}}
   public string Value{get{return acc.get_accValue(0)??"";}}
   public int State{get{return (int)acc.get_accState(0);}}
   public bool Has(string token){return (" "+css+" ").Contains(" "+token+" ");}
   public Node(A a){
    acc=a;role=(int)a.get_accRole(0);
    if(role!=20&&role!=43&&role!=37&&role!=42&&role!=22)return;
    IntPtr ptr;
    var service=a as IAccessibleServices;
    if(service==null)return;
    service.QueryService(ref ia,ref ia2,out ptr);
    if(ptr==IntPtr.Zero)return;
    try{
      var two=(IAccessibleTwo)Marshal.GetTypedObjectForIUnknown(ptr,typeof(IAccessibleTwo));
      int uid;string attrs;
      two.UniqueID(out uid);two.Attributes(out attrs);
      if(uid!=0)key=pid+"."+render+"."+uid;
      foreach(var part in (attrs??"").Split(';'))if(part.StartsWith("class:"))css=part.Substring(6);
    }finally{Marshal.Release(ptr);}
   }
 }
 public class Request {public string action,key,text;}
 class Row{public Node node;public string title;public bool active;}
 class Frame{public int depth;public string role;public List<string> lines=new List<string>();public string Text{get{return String.Join("\n",lines).Trim();}}}
 class Page{
   public List<Row> rows=new List<Row>();
   public List<Frame> frames=new List<Frame>();
   public Node home,editor,send;
   public bool running,atHome;
   int count;
   public void Walk(A acc,int depth,bool list=false,bool input=false,bool timeline=false,Frame frame=null){
    if(acc==null)return;
    Check(++count<6000&&depth<110,"WorkBuddy 页面过长，请收起工具详情后重试");
    var n=new Node(acc);
    if(n.role==18)throw new Problem("请先在电脑处理 WorkBuddy 弹窗");
    if(n.role==37&&n.Has("conversation-list-tab-button")&&n.Name=="新建任务"){home=n;atHome=n.Has("active");}
    if(n.Has("conversation-list-content"))list=true;
    if(list&&n.role==43&&n.Has("conversation-agent-card")&&n.key!=null){
     rows.Add(new Row{node=n,title=n.Name,active=n.css.Contains("_selected_")});return;
    }
    if(n.Has("cr-input-container"))input=true;
    if(input&&n.role==42&&n.css.Contains("_editable_")){Check(editor==null,unavailable);editor=n;return;}
    if(input&&n.role==43){
     if(n.Has("cr-send-button")&&n.Name=="发送")send=n;
     if(n.css.Contains("stop-button")||n.Name=="停止"||n.Name=="停止生成")running=true;
    }
    if(n.Has("conversation-timeline"))timeline=true;
    if(timeline&&n.Has("cr-frame")){
      frame=new Frame{depth=depth,role=n.Has("cr-frame--right")?"user":"ai"};frames.Add(frame);
    }
    if(frame!=null){
     if(n.role==22||n.role==43||n.Has("cr-toolbar")||n.Has("cr-process-row")||n.Has("cr-collapse"))return;
     if(n.role==41){var line=n.Name;if(line!=""&&(frame.role=="user"||depth>frame.depth+1&&!line.StartsWith("已完成 ")))frame.lines.Add(line);return;}
    }
    int total=acc.accChildCount;
    for(int i=1;i<=total;i++)Walk(acc.get_accChild(i) as A,depth+1,list,input,timeline,frame);
   }
   public Row Selected{get{return rows.SingleOrDefault(r=>r.active);}}
   public string Key{get{return atHome?home.key:Selected==null?null:Selected.node.key;}}
   public bool Busy{get{return running||send==null;}}
   public void Empty(){
     Check(editor!=null,unavailable);Check(!Busy,busy);
     string v=editor.Value;
     var paragraph=editor.acc.accChildCount==1?editor.acc.get_accChild(1) as A:null;
     var hint=paragraph!=null&&paragraph.accChildCount==3?paragraph.get_accChild(3) as A:null;
     Check(hint!=null&&v=="\uFEFF\n"+hint.get_accName(0)&&(send.State&1)==1,draft);
   }
   public object Chat(){
    Check(Key!=null,changed);
    var messages=frames.Where(f=>f.Text!="").Select(f=>new{role=f.role,text=f.Text}).ToArray();
    return new{key=Key,title=atHome?"新建任务":Selected.title,messages,running=Busy};
   }
 }
 // Verify the selected sidebar entry again after traversing a potentially long transcript.
 static void VerifySelection(Page page){
   var tab=new Node(page.home.acc);
   Check(tab.key==page.home.key&&tab.Has("active")==page.atHome,changed);
   if(!page.atHome&&page.Selected!=null){
     var selected=new Node(page.Selected.node.acc);
     Check(selected.key==page.Selected.node.key&&selected.css.Contains("_selected_"),changed);
   }
 }
 static Page Read(){
   Guard();
   object obj;
   AccessibleObjectFromWindow(render,0xfffffffc,ref ia,out obj);
   var page=new Page();
   page.Walk(obj as A,0);
   Check(page.home!=null,unavailable);
   VerifySelection(page);
   return page;
 }
 static Page Snapshot(){
   for(int i=0;i<3;i++){
    try{return Read();}catch(COMException){Thread.Sleep(150);}catch(InvalidCastException){Thread.Sleep(150);}
   }
   return Read();
 }
 static object Handle(Request b){
   Connect(b.action!="state"&&b.action!="inspect"&&b.action!="directory");
   var p=Snapshot();
   if(b.action=="probe"||b.action=="inspect")return new{ready=true};
   if(b.action=="catalog"||b.action=="directory")return new{items=p.rows.Select(r=>new{key=r.node.key,title=r.title}).ToArray()};
   if(b.action=="new"||b.action=="open"){
    Node target=b.action=="new"?p.home:p.rows.Select(r=>r.node).SingleOrDefault(n=>n.key==b.key);
    Check(target!=null&&target.key!=null,changed);
    if(target.key!=p.Key){
     if(p.editor!=null&&!p.Busy)p.Empty();
     Guard();target.acc.accDoDefaultAction(0);
     for(int i=0;i<5;i++){
       Thread.Sleep(300);p=Snapshot();if(p.Key==target.key&&p.editor!=null)break;
     }
    }
    Check(p.Key==target.key,changed);
    Check(p.editor!=null,unavailable);
    if(p.atHome)p.Empty();
    return p.Chat();
   }
   Check(p.Key!=null&&p.Key==b.key,changed);
   if(b.action=="state")return p.Chat();
   Check(b.action=="send"&&b.text!=null&&b.text.Length>0&&b.text.Length<=2000&&!b.text.Any(Char.IsControl),"WorkBuddy 仅支持 2000 字以内的单行文字");
   p.Empty();
   if(GetForegroundWindow()!=win){SetForegroundWindow(win);Thread.Sleep(150);}
   p.editor.acc.accSelect(1,0);Thread.Sleep(150);
   Guard();
   Check(win==GetForegroundWindow()&&(p.editor.State&4)!=0,"请将 WorkBuddy 主窗口切到前台后重试");
   p.Empty();
   VerifySelection(p);
   // Target only the verified WorkBuddy HWND. Never send Enter or use the global clipboard.
   for(int i=0;i<b.text.Length;i++){
     if(i%24==0)Check(win==GetForegroundWindow()&&(p.editor.State&4)!=0,changed);
     Check(PostMessage(win,258,(IntPtr)b.text[i],(IntPtr)1),"输入失败，请检查电脑上的草稿");
   }
   Thread.Sleep(400);
   var filled=Snapshot();
   Check(filled.Key==b.key&&filled.editor!=null&&filled.editor.key==p.editor.key&&filled.send!=null&&filled.send.key==p.send.key,changed);
   Check(!filled.Busy&&(filled.send.State&1)==0&&filled.editor.Value==b.text,"输入内容未完全匹配，未发送。请检查电脑上的草稿");
   Guard();
   Check(win==GetForegroundWindow()&&(filled.editor.State&4)!=0&&filled.editor.Value==b.text,changed);
   VerifySelection(filled);
   filled.send.acc.accDoDefaultAction(0);
   for(int i=0;i<6;i++){
    Thread.Sleep(350);
    var after=Snapshot();
    var last=after.frames.LastOrDefault(f=>f.role=="user");
    if(after.Key!=null&&!after.atHome&&(p.atHome?!p.rows.Any(r=>r.node.key==after.Key):after.Key==b.key)&&last!=null&&last.Text==b.text&&after.editor!=null&&after.editor.Value!=b.text)return after.Chat();
   }
   throw new Problem(uncertain);
 }
 [STAThread]public static void Main(){
   Console.InputEncoding=Console.OutputEncoding=new UTF8Encoding(false);
   var json=new JavaScriptSerializer();
   try{Console.Write(json.Serialize(Handle(json.Deserialize<Request>(Console.In.ReadToEnd()))));}
   catch(Problem e){Console.Write(json.Serialize(new{error=e.Message}));}
   catch(Exception){Console.Write(json.Serialize(new{error=unavailable}));}
 }
}
