package org.novacommunity.mobile;

import com.nimbusds.jose.*;
import com.nimbusds.jose.crypto.DirectDecrypter;
import com.nimbusds.jose.crypto.DirectEncrypter;
import com.nimbusds.jose.util.Base64URL;
import com.nimbusds.jwt.EncryptedJWT;
import com.nimbusds.jwt.JWTClaimsSet;
import java.util.Collections;
import java.util.Date;
import java.util.Map;
import java.util.UUID;

// Same compact JWE contract as src/nova/secure-link.mjs. Only task metadata is requested.
final class WatchPacket {
    final String id = UUID.randomUUID().toString();
    private final byte[] key;
    WatchPacket(String secret) { key = new Base64URL(secret).decode(); }
    String request(String cursor) throws Exception {
        Map<String,String> body = new java.util.HashMap<>();
        body.put("op","watch");
        body.put("cursor",cursor);
        JWTClaimsSet claims = new JWTClaimsSet.Builder().audience("nova-computer").jwtID(id)
            .issueTime(new Date()).expirationTime(new Date(System.currentTimeMillis()+90000))
            .claim("body",body).build();
        EncryptedJWT jwt = new EncryptedJWT(new JWEHeader.Builder(JWEAlgorithm.DIR, EncryptionMethod.A256GCM)
            .type(JOSEObjectType.JWT).build(), claims);
        jwt.encrypt(new DirectEncrypter(key));
        return jwt.serialize();
    }
    Map<String,Object> read(String response) throws Exception {
        EncryptedJWT jwt = EncryptedJWT.parse(response);
        if (!JWEAlgorithm.DIR.equals(jwt.getHeader().getAlgorithm()) ||
            !EncryptionMethod.A256GCM.equals(jwt.getHeader().getEncryptionMethod())) throw new SecurityException();
        jwt.decrypt(new DirectDecrypter(key));
        JWTClaimsSet c = jwt.getJWTClaimsSet();
        long now=System.currentTimeMillis();
        if (!id.equals(c.getJWTID()) || !c.getAudience().equals(Collections.singletonList("nova-phone"))
            || c.getExpirationTime()==null || c.getExpirationTime().getTime()<now-10000
            || c.getIssueTime()==null || c.getIssueTime().getTime()>now+10000
            || c.getIssueTime().getTime()<now-100000) throw new SecurityException();
        return c.getJSONObjectClaim("body");
    }
}
