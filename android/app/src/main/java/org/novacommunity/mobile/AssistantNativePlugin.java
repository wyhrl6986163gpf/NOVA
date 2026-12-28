package org.novacommunity.mobile;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AssistantNative")
public class AssistantNativePlugin extends Plugin {

    private final AtomicBoolean apkDownloading = new AtomicBoolean(false);

    @PluginMethod
    public void saveAttachment(PluginCall call) {
        String data = call.getString("base64");
        if (data == null || data.length() > 32 * 1024 * 1024) {
            call.reject("附件过大");
            return;
        }
        String name = new File(call.getString("name", "NOVA")).getName();
        Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType(call.getString("mime", "application/octet-stream"));
        picker.putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(call, picker, "onSaveAttachment");
        } catch (Exception e) {
            call.reject("无法打开系统文件选择器");
        }
    }

    @ActivityCallback
    private void onSaveAttachment(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            call.resolve();
            return;
        }
        Uri uri = data.getData();
        if (uri == null || !"content".equals(uri.getScheme())) {
            call.reject("保存位置不可用");
            return;
        }
        new Thread(() -> {
            try (java.io.OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new java.io.IOException();
                String encoded = call.getString("base64");
                for (int i = 0; i < encoded.length(); i += 65536) {
                    out.write(Base64.decode(encoded.substring(i, Math.min(i + 65536, encoded.length())), Base64.NO_WRAP));
                }
            } catch (Exception e) {
                call.reject("下载失败，请检查剩余空间或更换保存位置");
                return;
            }
            JSObject response = new JSObject();
            response.put("saved", true);
            call.resolve(response);
        }, "nova-save").start();
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开通知设置: " + e.getMessage());
        }
    }

    /** 打开本应用系统设置页（麦克风等权限可在此开启） */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开应用设置: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openWithChooser(PluginCall call) {
        String base64 = call.getString("base64");
        String mime = call.getString("mime", "*/*");
        String name = call.getString("name", "file");
        if (base64 == null || base64.isEmpty()) {
            call.reject("base64 required");
            return;
        }
        try {
            String pure = base64;
            int comma = base64.indexOf(',');
            if (base64.startsWith("data:") && comma > 0) {
                pure = base64.substring(comma + 1);
            }
            byte[] bytes = Base64.decode(pure, Base64.DEFAULT);
            java.io.File cache = new java.io.File(getContext().getCacheDir(), "share");
            if (!cache.exists()) cache.mkdirs();
            String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
            if (safe.isEmpty()) safe = "file";
            java.io.File out = new java.io.File(cache, safe);
            try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
                fos.write(bytes);
            }
            Uri uri =
                androidx.core.content.FileProvider.getUriForFile(
                    getContext(), getContext().getPackageName() + ".fileprovider", out);
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mime != null && !mime.isEmpty() ? mime : "*/*");
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(view, "打开方式");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开文件: " + e.getMessage());
        }
    }

    /**
     * 打开系统相册/照片选择器（非 Documents「最近」）。
     * Android 13+：MediaStore.ACTION_PICK_IMAGES；更早：ACTION_PICK。
     */
    @PluginMethod
    public void pickAlbumImages(PluginCall call) {
        int limit = 8;
        Integer lim = call.getInt("limit");
        if (lim != null && lim > 0) limit = Math.min(lim, 20);

        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
            intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, limit);
        } else {
            intent = new Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
            intent.setType("image/*");
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        startActivityForResult(call, intent, "onAlbumPicked");
    }

    @ActivityCallback
    private void onAlbumPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.reject("User cancelled photos app");
            return;
        }
        Intent data = result.getData();
        if (data == null) {
            call.reject("No image data");
            return;
        }

        List<Uri> uris = new ArrayList<>();
        if (data.getClipData() != null) {
            int n = data.getClipData().getItemCount();
            for (int i = 0; i < n; i++) {
                Uri u = data.getClipData().getItemAt(i).getUri();
                if (u != null) uris.add(u);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }

        if (uris.isEmpty()) {
            call.reject("No images selected");
            return;
        }

        try {
            JSArray images = new JSArray();
            int i = 0;
            for (Uri uri : uris) {
                JSObject item = uriToImageObject(uri, i++);
                if (item != null) images.put(item);
            }
            if (images.length() == 0) {
                call.reject("Failed to read images");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("images", images);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Read images failed: " + e.getMessage());
        }
    }

    private JSObject uriToImageObject(Uri uri, int index) {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            Bitmap bmp = BitmapFactory.decodeStream(in);
            if (bmp == null) return null;

            int maxEdge = 1600;
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            float scale = Math.min(1f, maxEdge / (float) Math.max(w, h));
            if (scale < 1f) {
                Bitmap scaled =
                    Bitmap.createScaledBitmap(bmp, Math.round(w * scale), Math.round(h * scale), true);
                bmp.recycle();
                bmp = scaled;
            }

            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 88, bos);
            bmp.recycle();
            String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);

            JSObject item = new JSObject();
            item.put("base64", b64);
            item.put("mime", "image/jpeg");
            item.put("name", "album_" + System.currentTimeMillis() + "_" + index + ".jpg");
            return item;
        } catch (Exception e) {
            return null;
        }
    }

    @PluginMethod
    public void isSystemDark(PluginCall call) {
        int night =
            getContext().getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK;
        JSObject ret = new JSObject();
        ret.put("dark", night == Configuration.UI_MODE_NIGHT_YES);
        call.resolve(ret);
    }

    @PluginMethod
    public void getSafeArea(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject ret = new JSObject();
            float density = getContext().getResources().getDisplayMetrics().density;
            View decor = getActivity().getWindow().getDecorView();
            int top = 0;
            int bottom = 0;
            int left = 0;
            int right = 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                WindowInsets insets = decor.getRootWindowInsets();
                if (insets != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        android.graphics.Insets sys =
                            insets.getInsets(WindowInsets.Type.systemBars());
                        top = sys.top;
                        bottom = sys.bottom;
                        left = sys.left;
                        right = sys.right;
                    } else {
                        top = insets.getSystemWindowInsetTop();
                        bottom = insets.getSystemWindowInsetBottom();
                        left = insets.getSystemWindowInsetLeft();
                        right = insets.getSystemWindowInsetRight();
                    }
                }
            }
            ret.put("top", top / density);
            ret.put("bottom", bottom / density);
            ret.put("left", left / density);
            ret.put("right", right / density);
            call.resolve(ret);
        });
    }
}
