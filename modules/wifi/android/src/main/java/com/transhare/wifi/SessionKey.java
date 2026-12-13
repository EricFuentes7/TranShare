package com.transhare.wifi;

import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import javax.crypto.KeyAgreement;

// One ephemeral pair per session. This encrypts the path without authenticating identity.
final class SessionKey {
    private final KeyPair pair;

    SessionKey() throws GeneralSecurityException {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        pair = generator.generateKeyPair();
    }

    static String fingerprint(String secret) throws GeneralSecurityException {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(secret.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        return String.format(java.util.Locale.ROOT, "%02X%02X%02X", hash[0], hash[1], hash[2]);
    }

    byte[] publicBytes() {
        return pair.getPublic().getEncoded();
    }

    String agree(byte[] encoded) throws GeneralSecurityException {
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(pair.getPrivate());
        agreement.doPhase(KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(encoded)), true);
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(agreement.generateSecret());
        return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
    }
}
