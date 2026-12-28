package org.novacommunity.mobile;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

@CapacitorPlugin(name = "NovaLink")
public class NovaLinkPlugin extends Plugin {
    private final ExecutorService io = Executors.newFixedThreadPool(3);

    // The QR supplies the trust anchor. Keep the platform IP/SAN check and never follow redirects.
    private static final class Pinned implements X509TrustManager {
        private final byte[] fingerprint;
        Pinned(String value) { fingerprint = Base64.decode(value, Base64.DEFAULT); }
        public void checkServerTrusted(X509Certificate[] chain, String auth) throws CertificateException {
            if (chain == null || chain.length == 0) throw new CertificateException("Empty chain");
            chain[0].checkValidity();
            try {
                byte[] actual = MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded());
                if (!MessageDigest.isEqual(actual, fingerprint)) throw new CertificateException("Pin mismatch");
            } catch (java.security.NoSuchAlgorithmException ex) { throw new CertificateException(ex); }
        }
        public void checkClientTrusted(X509Certificate[] chain, String auth) throws CertificateException {
            throw new CertificateException("Client certificates not supported");
        }
        public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }

    @PluginMethod
    public void request(PluginCall call) {
        io.execute(() -> {
            HttpsURLConnection connection = null;
            try {
                String address = call.getString("address", "");
                if (!address.matches("(10|192[.]168|172[.](1[6-9]|2[0-9]|3[01])|100[.](6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))[.][0-9.]+")
                    || !android.util.Patterns.IP_ADDRESS.matcher(address).matches()) {
                    call.reject("请选择电脑的内网 IPv4 地址");
                    return;
                }
                SSLContext ssl = SSLContext.getInstance("TLS");
                ssl.init(null, new TrustManager[]{new Pinned(call.getString("pin",""))},null);
                URL url = new URL("https://" + address + ":43822/api/nova");
                connection = (HttpsURLConnection) url.openConnection(java.net.Proxy.NO_PROXY);
                connection.setSSLSocketFactory(ssl.getSocketFactory());
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(5000);
                connection.setReadTimeout("state".equals(call.getObject("body").optString("op")) ? 6500 : 80000);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type","application/json");
                connection.setRequestProperty("Authorization","Bearer " + call.getString("token",""));
                connection.setDoOutput(true);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(call.getObject("body").toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = connection.getResponseCode();
                try (InputStream input = status == 200 ? connection.getInputStream() : connection.getErrorStream()) {
                    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                    byte[] b = new byte[8192];
                    int count;
                    while ((count = input.read(b)) >= 0) {
                        if (buffer.size() + count > 8388608) throw new java.io.IOException("Response too large");
                        buffer.write(b,0,count);
                    }
                    call.resolve(new JSObject(buffer.toString("UTF-8")));
                }
            } catch (javax.net.ssl.SSLException ex) {
                call.reject("电脑证书已变化，请重新扫码配对");
            } catch (Exception ex) {
                call.reject("无法连接电脑，请检查 Wi-Fi 和电脑端 NOVA");
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }
    @Override protected void handleOnDestroy() { io.shutdownNow(); }
}
