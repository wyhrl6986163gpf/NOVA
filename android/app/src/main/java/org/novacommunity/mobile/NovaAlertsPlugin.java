package org.novacommunity.mobile;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name="NovaAlerts", permissions={
    @Permission(alias="alerts", strings={Manifest.permission.POST_NOTIFICATIONS})
})
public class NovaAlertsPlugin extends Plugin {
    @PluginMethod public void enable(PluginCall call) {
        if (Build.VERSION.SDK_INT>=33 && getPermissionState("alerts")!=PermissionState.GRANTED)
            requestPermissionForAlias("alerts",call,"permissionResult");
        else permissionResult(call);
    }
    @PermissionCallback private void permissionResult(PluginCall call) {
        String key=call.getString("key",""), access=call.getString("access","");
        if (!key.matches("[A-Za-z0-9_-]{43}") || !access.matches("[A-Za-z0-9_-]{43}")) {
            call.reject("请先绑定电脑");return;
        }
        if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            call.reject("请在系统设置中允许 NOVA 发送通知");return;
        }
        try {
            Intent intent=new Intent(getContext(),NovaMessageService.class);
            intent.putExtra("relay",call.getString("relay","")).putExtra("key",key).putExtra("access",access);
            ContextCompat.startForegroundService(getContext(),intent);
            call.resolve();
        } catch(Exception e) {call.reject("请在前台重新开启任务通知");}
    }
    @PluginMethod public void disable(PluginCall call) {
        getContext().stopService(new Intent(getContext(),NovaMessageService.class));
        call.resolve();
    }
    @PluginMethod public void takeTarget(PluginCall call) {
        getActivity().runOnUiThread(()->{
            Intent i=getActivity().getIntent();
            String id=i.getStringExtra("novaTask");
            i.removeExtra("novaTask");
            JSObject result=new JSObject();
            if(id!=null && id.matches("[0-9a-f-]{36}")) result.put("id",id);
            call.resolve(result);
        });
    }
    @Override protected void handleOnNewIntent(Intent intent) {
        if(intent.hasExtra("novaTask")){
            getActivity().setIntent(intent);
            notifyListeners("taskOpened",new JSObject());
        }
    }
}
