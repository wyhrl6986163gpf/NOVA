package org.novacommunity.mobile;

import android.app.*;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;

public final class NovaMessageService extends Service {
    private static final String LIVE="nova_link", EVENTS="nova_tasks";
    private static final int SERVICE=271;
    private volatile Thread worker;
    private String access;
    private NotificationManager notifications;
    @Override public IBinder onBind(Intent intent){return null;}
    @Override public void onCreate(){
        super.onCreate();
        notifications=getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=26){
            notifications.createNotificationChannel(new NotificationChannel(LIVE,"电脑连接",NotificationManager.IMPORTANCE_LOW));
            notifications.createNotificationChannel(new NotificationChannel(EVENTS,"Codex 任务消息",NotificationManager.IMPORTANCE_HIGH));
        }
    }
    private PendingIntent target(String id){
        Intent intent=new Intent(this,MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if(id!=null)intent.putExtra("novaTask",id).setAction("nova.task."+id);
        return PendingIntent.getActivity(this,0,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    private Notification connection(String text){
        return new NotificationCompat.Builder(this,LIVE).setSmallIcon(R.drawable.nova_message)
            .setContentTitle("NOVA · 任务通知").setContentText(text).setContentIntent(target(null))
            .setOnlyAlertOnce(true).setSilent(true).setOngoing(true).build();
    }
    private void message(String id,String phase){
        if(!id.matches("[0-9a-f-]{36}"))return;
        String text;
        switch(phase){
            case "done":text="任务已完成";break;
            case "failed":text="任务执行失败";break;
            case "attention":text="有请求待确认";break;
            case "interrupted":text="任务已中断";break;
            default:return;
        }
        Notification n=new NotificationCompat.Builder(this,EVENTS).setSmallIcon(R.drawable.nova_message)
            .setContentTitle("Codex · "+text).setContentText("点按查看对应会话")
            .setPriority(NotificationCompat.PRIORITY_HIGH).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(target(id)).setAutoCancel(true).build();
        notifications.notify(id,272,n);
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        String relay=intent.getStringExtra("relay");
        if(relay==null||!relay.matches("https://[a-z0-9.-]+(:[0-9]+)?")){stopSelf();return START_NOT_STICKY;}
        String next=intent.getStringExtra("access"), key=intent.getStringExtra("key");
        if(next==null||key==null){stopSelf();return START_NOT_STICKY;}
        if(next.equals(access)&&worker!=null&&worker.isAlive())return START_NOT_STICKY;
        if(worker!=null)worker.interrupt();
        access=next;
        startForeground(SERVICE,connection("正在连接电脑…"));
        worker=new Thread(()->listen(next,key,relay),"NOVA-messages");
        worker.start();
        return START_NOT_STICKY;
    }
    private void listen(String token,String key,String relay){
        String cursor="";
        int failures=0;
        boolean online=false;
        while(worker==Thread.currentThread()){
            try {
                Map<String,Object> result=exchange(token,key,cursor,relay);
                if(worker!=Thread.currentThread())return;
                if(!(result.get("cursor") instanceof String)||!(result.get("events") instanceof List))throw new IOException();
                if(!online) notifications.notify(SERVICE,connection("正在接收电脑上的任务消息"));
                online=true;
                failures=0;
                for(Object value:(List<?>)result.get("events")){
                    if(value instanceof Map){
                        Map<?,?> m=(Map<?,?>)value;
                        message(String.valueOf(m.get("id")),String.valueOf(m.get("phase")));
                    }
                }
                cursor=(String)result.get("cursor");
            }catch(Exception e){
                if(worker!=Thread.currentThread())return;
                if(online||failures==0)notifications.notify(SERVICE,connection("连接暂时中断，正在重试"));
                online=false;
                try{Thread.sleep(Math.min(60000,3000L<<Math.min(5,failures++)));}
                catch(InterruptedException stop){return;}
            }
        }
    }
    private Map<String,Object> exchange(String token,String key,String cursor,String relay)throws Exception{
        WatchPacket packet=new WatchPacket(key);
        HttpsURLConnection conn=(HttpsURLConnection)new URL(relay+"/exchange").openConnection();
        try{
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(40000);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Content-Type","text/plain");
            conn.setRequestProperty("Authorization","Bearer "+token);
            try(OutputStream out=conn.getOutputStream()){out.write(packet.request(cursor).getBytes(StandardCharsets.UTF_8));}
            if(conn.getResponseCode()!=200)throw new IOException();
            try(InputStream in=conn.getInputStream(); ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
                byte[] buf=new byte[4096];
                int count;
                while((count=in.read(buf))!=-1){
                    if(bytes.size()+count>128*1024)throw new IOException();
                    bytes.write(buf,0,count);
                }
                return packet.read(bytes.toString("UTF-8"));
            }
        }finally{conn.disconnect();}
    }
    @Override public void onDestroy(){
        Thread prev=worker;
        worker=null;
        if(prev!=null)prev.interrupt();
        stopForeground(STOP_FOREGROUND_REMOVE);
        notifications.cancelAll();
        super.onDestroy();
    }
}
