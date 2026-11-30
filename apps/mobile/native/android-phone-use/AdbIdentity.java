package com.yanzhi.mobile.phoneuse;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.BasicConstraints;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.KeyUsage;
import org.bouncycastle.cert.X509CertificateHolder;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.operator.ContentSigner;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;

import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Date;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Owns the app's ADB RSA identity. The private key never leaves app-private
 * storage and is only used for ADB TLS authentication and pairing.
 */
final class AdbIdentity {
    private static final String PREFS = "yz_phone_use_adb";
    private static final String PRIVATE_KEY = "private_pkcs8";
    private static final String CERTIFICATE = "certificate_der";
    private static final String PUBLIC_KEY = "public_openssh";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "yanzhi_adb_identity_key";

    final PrivateKey privateKey;
    final PublicKey publicKey;
    final X509Certificate certificate;
    final String adbPublicKey;

    private AdbIdentity(PrivateKey privateKey, PublicKey publicKey, X509Certificate certificate, String adbPublicKey) {
        this.privateKey = privateKey;
        this.publicKey = publicKey;
        this.certificate = certificate;
        this.adbPublicKey = adbPublicKey;
    }

    static AdbIdentity loadOrCreate(Context context) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String priv = prefs.getString(PRIVATE_KEY, "");
        String cert = prefs.getString(CERTIFICATE, "");
        String pub = prefs.getString(PUBLIC_KEY, "");
        if (!priv.isEmpty() && !cert.isEmpty() && !pub.isEmpty()) {
            try {
                return parse(decryptPrivateKey(priv), cert, pub);
            } catch (Exception ignored) {
                prefs.edit().clear().apply();
            }
        }

        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048, new SecureRandom());
        KeyPair pair = generator.generateKeyPair();
        X509Certificate certificate = selfSigned(pair);
        String adbPublicKey = encodeAdbPublicKey(pair.getPublic());
        AdbIdentity identity = new AdbIdentity(
            pair.getPrivate(), pair.getPublic(), certificate, adbPublicKey);
        prefs.edit()
            .putString(PRIVATE_KEY, encryptPrivateKey(pair.getPrivate()))
            .putString(CERTIFICATE, Base64.encodeToString(certificate.getEncoded(), Base64.NO_WRAP))
            .putString(PUBLIC_KEY, adbPublicKey)
            .apply();
        return identity;
    }

    static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        try {
            KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
            keyStore.load(null);
            if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {
            // The next identity generation will replace an unusable alias.
        }
    }

    private static AdbIdentity parse(byte[] keyDer, String certificate, String publicKey) throws Exception {
        byte[] certDer = Base64.decode(certificate, Base64.NO_WRAP);
        PrivateKey key = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(keyDer));
        X509Certificate cert = (X509Certificate) java.security.cert.CertificateFactory
            .getInstance("X.509")
            .generateCertificate(new java.io.ByteArrayInputStream(certDer));
        PublicKey pub = KeyFactory.getInstance("RSA").generatePublic(
            new X509EncodedKeySpec(cert.getPublicKey().getEncoded()));
        return new AdbIdentity(key, pub, cert, publicKey);
    }

    private static String encryptPrivateKey(PrivateKey privateKey) throws Exception {
        SecretKey key = identityKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] encrypted = cipher.doFinal(privateKey.getEncoded());
        return "v2:" + Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP)
            + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP);
    }

    private static byte[] decryptPrivateKey(String stored) throws Exception {
        String[] parts = stored.split(":", 3);
        if (parts.length != 3 || !"v2".equals(parts[0])) {
            throw new IllegalArgumentException("unsupported ADB key storage");
        }
        byte[] iv = Base64.decode(parts[1], Base64.NO_WRAP);
        byte[] encrypted = Base64.decode(parts[2], Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, identityKey(), new GCMParameterSpec(128, iv));
        return cipher.doFinal(encrypted);
    }

    private static SecretKey identityKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private static X509Certificate selfSigned(KeyPair pair) throws Exception {
        long now = System.currentTimeMillis();
        X500Name name = new X500Name("CN=yanzhi-adb");
        JcaX509v3CertificateBuilder builder = new JcaX509v3CertificateBuilder(
            name,
            new BigInteger(96, new SecureRandom()).abs().add(BigInteger.ONE),
            new Date(now - 24L * 60L * 60L * 1000L),
            new Date(now + 10L * 365L * 24L * 60L * 60L * 1000L),
            name,
            pair.getPublic());
        builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(false));
        builder.addExtension(Extension.keyUsage, true, new KeyUsage(KeyUsage.digitalSignature));
        ContentSigner signer = new JcaContentSignerBuilder("SHA256withRSA").build(pair.getPrivate());
        X509CertificateHolder holder = builder.build(signer);
        return new JcaX509CertificateConverter().getCertificate(holder);
    }

    private static String encodeAdbPublicKey(PublicKey key) throws Exception {
        java.security.interfaces.RSAPublicKey rsa = (java.security.interfaces.RSAPublicKey) key;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        writeSshString(out, "ssh-rsa".getBytes(StandardCharsets.US_ASCII));
        writeMpint(out, rsa.getPublicExponent());
        writeMpint(out, rsa.getModulus());
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP) + " yanzhi@android";
    }

    private static void writeSshString(ByteArrayOutputStream out, byte[] value) {
        writeUint32(out, value.length);
        out.write(value, 0, value.length);
    }

    private static void writeMpint(ByteArrayOutputStream out, BigInteger value) {
        byte[] bytes = value.toByteArray();
        writeUint32(out, bytes.length);
        out.write(bytes, 0, bytes.length);
    }

    private static void writeUint32(ByteArrayOutputStream out, int value) {
        out.write((value >>> 24) & 0xff);
        out.write((value >>> 16) & 0xff);
        out.write((value >>> 8) & 0xff);
        out.write(value & 0xff);
    }
}
