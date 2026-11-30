package com.yanzhi.mobile.phoneuse;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;

/**
 * SPAKE2 over the Ed25519 group, matching the public ADB pairing protocol.
 *
 * The implementation is deliberately limited to the 32-byte ADB message and
 * 64-byte key-material shape. It is not a general-purpose crypto API.
 */
final class Spake2 {
    private static final BigInteger P = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19));
    private static final BigInteger L = BigInteger.ONE.shiftLeft(252)
        .add(new BigInteger("27742317777372353535851937790883648493"));
    private static final BigInteger D = BigInteger.valueOf(-121665)
        .multiply(BigInteger.valueOf(121666).modInverse(P))
        .mod(P);
    private static final EdPoint BASE = decode(hex(
        "5866666666666666666666666666666666666666666666666666666666666666"));
    private static final EdPoint M = decode(hex(
        "5ada7e4bf6ddd9adb6626d32131c6b5c51a1e347a3478f53cfcf441b88eed12e"));
    private static final EdPoint N = decode(hex(
        "10e3df0ae37d8e7a99b5fe74b44672103dbddcbd06af680d71329a11693bc778"));
    private static final byte[] CLIENT_NAME = asciiWithNul("adb pair client");
    private static final byte[] SERVER_NAME = asciiWithNul("adb pair server");

    private final boolean client;
    private final byte[] passwordHash;
    private final BigInteger privateScalar;
    private final BigInteger passwordScalar;
    private final byte[] ownMessage;

    static Spake2 client(byte[] password, SecureRandom random) throws Exception {
        return new Spake2(true, password, random);
    }

    static Spake2 server(byte[] password, SecureRandom random) throws Exception {
        return new Spake2(false, password, random);
    }

    private Spake2(boolean client, byte[] password, SecureRandom random) throws Exception {
        if (password == null || password.length == 0) throw new IllegalArgumentException("empty password");
        this.client = client;
        this.passwordHash = sha512(password);
        this.privateScalar = randomScalar(random).shiftLeft(3);
        this.passwordScalar = passwordScalar(passwordHash);

        EdPoint ephemeral = BASE.multiply(privateScalar);
        EdPoint mask = (client ? M : N).multiply(passwordScalar);
        this.ownMessage = ephemeral.add(mask).encode();
    }

    byte[] message() {
        return ownMessage.clone();
    }

    byte[] process(byte[] peerMessage) throws Exception {
        if (peerMessage == null || peerMessage.length != 32) {
            throw new IllegalArgumentException("invalid SPAKE2 message");
        }
        EdPoint peer = decode(peerMessage);
        EdPoint peerMask = (client ? N : M).multiply(passwordScalar);
        byte[] shared = peer.subtract(peerMask).multiply(privateScalar).encode();

        MessageDigest digest = MessageDigest.getInstance("SHA-512");
        if (client) {
            updateWithLength(digest, CLIENT_NAME);
            updateWithLength(digest, SERVER_NAME);
            updateWithLength(digest, ownMessage);
            updateWithLength(digest, peerMessage);
        } else {
            updateWithLength(digest, CLIENT_NAME);
            updateWithLength(digest, SERVER_NAME);
            updateWithLength(digest, peerMessage);
            updateWithLength(digest, ownMessage);
        }
        updateWithLength(digest, shared);
        updateWithLength(digest, passwordHash);
        return digest.digest();
    }

    static byte[] scalarBaseForTest(byte[] scalar) {
        return BASE.multiply(littleEndian(scalar)).encode();
    }

    private static BigInteger randomScalar(SecureRandom random) {
        byte[] bytes = new byte[64];
        random.nextBytes(bytes);
        return littleEndian(bytes).mod(L);
    }

    private static BigInteger passwordScalar(byte[] hash) {
        BigInteger scalar = littleEndian(hash).mod(L);
        BigInteger order = L;
        for (int bit = 0; bit < 3; bit++) {
            if (scalar.testBit(bit)) scalar = scalar.add(order);
            order = order.shiftLeft(1);
        }
        return scalar;
    }

    private static void updateWithLength(MessageDigest digest, byte[] value) {
        long length = value.length;
        for (int i = 0; i < 8; i++) {
            digest.update((byte) (length & 0xff));
            length >>>= 8;
        }
        digest.update(value);
    }

    private static byte[] sha512(byte[] value) throws Exception {
        return MessageDigest.getInstance("SHA-512").digest(value);
    }

    private static BigInteger littleEndian(byte[] value) {
        byte[] bigEndian = new byte[value.length];
        for (int i = 0; i < value.length; i++) bigEndian[i] = value[value.length - 1 - i];
        return new BigInteger(1, bigEndian);
    }

    private static byte[] littleEndian32(BigInteger value) {
        byte[] out = new byte[32];
        byte[] bigEndian = value.mod(P).toByteArray();
        for (int i = 0; i < 32 && i < bigEndian.length; i++) {
            out[i] = bigEndian[bigEndian.length - 1 - i];
        }
        return out;
    }

    private static EdPoint decode(byte[] encoded) {
        if (encoded == null || encoded.length != 32) throw new IllegalArgumentException("invalid Ed25519 point");
        byte[] yBytes = encoded.clone();
        int sign = (yBytes[31] >>> 7) & 1;
        yBytes[31] &= 0x7f;
        BigInteger y = littleEndian(yBytes);
        if (y.compareTo(P) >= 0) throw new IllegalArgumentException("non-canonical Ed25519 point");

        BigInteger y2 = y.multiply(y).mod(P);
        BigInteger u = y2.subtract(BigInteger.ONE).mod(P);
        BigInteger v = D.multiply(y2).add(BigInteger.ONE).mod(P);
        BigInteger x2 = u.multiply(v.modInverse(P)).mod(P);
        BigInteger x = x2.modPow(P.add(BigInteger.valueOf(3)).shiftRight(3), P);
        if (!x.multiply(x).mod(P).equals(x2)) {
            BigInteger sqrtMinusOne = BigInteger.TWO.modPow(P.subtract(BigInteger.ONE).shiftRight(2), P);
            x = x.multiply(sqrtMinusOne).mod(P);
        }
        if (!x.multiply(x).mod(P).equals(x2)) throw new IllegalArgumentException("point is not on Ed25519");
        if (x.testBit(0) != (sign == 1)) x = P.subtract(x).mod(P);
        if (x.signum() == 0 && sign == 1) throw new IllegalArgumentException("invalid Ed25519 sign");
        return new EdPoint(x, y, BigInteger.ONE, x.multiply(y).mod(P));
    }

    private static byte[] asciiWithNul(String value) {
        byte[] text = value.getBytes(StandardCharsets.US_ASCII);
        return Arrays.copyOf(text, text.length + 1);
    }

    private static byte[] hex(String value) {
        byte[] out = new byte[value.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(value.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static final class EdPoint {
        static final EdPoint IDENTITY = new EdPoint(BigInteger.ZERO, BigInteger.ONE, BigInteger.ONE, BigInteger.ZERO);

        final BigInteger x;
        final BigInteger y;
        final BigInteger z;
        final BigInteger t;

        EdPoint(BigInteger x, BigInteger y, BigInteger z, BigInteger t) {
            this.x = x.mod(P);
            this.y = y.mod(P);
            this.z = z.mod(P);
            this.t = t.mod(P);
        }

        EdPoint add(EdPoint other) {
            BigInteger a = y.subtract(x).multiply(other.y.subtract(other.x)).mod(P);
            BigInteger b = y.add(x).multiply(other.y.add(other.x)).mod(P);
            BigInteger c = t.multiply(BigInteger.TWO).multiply(D).multiply(other.t).mod(P);
            BigInteger d = z.multiply(BigInteger.TWO).multiply(other.z).mod(P);
            BigInteger e = b.subtract(a).mod(P);
            BigInteger f = d.subtract(c).mod(P);
            BigInteger g = d.add(c).mod(P);
            BigInteger h = b.add(a).mod(P);
            return new EdPoint(e.multiply(f), g.multiply(h), f.multiply(g), e.multiply(h));
        }

        EdPoint subtract(EdPoint other) {
            return add(other.negate());
        }

        EdPoint negate() {
            return new EdPoint(x.negate().mod(P), y, z, t.negate().mod(P));
        }

        EdPoint multiply(BigInteger scalar) {
            EdPoint result = IDENTITY;
            EdPoint addend = this;
            BigInteger k = scalar;
            while (k.signum() > 0) {
                if (k.testBit(0)) result = result.add(addend);
                addend = addend.add(addend);
                k = k.shiftRight(1);
            }
            return result;
        }

        byte[] encode() {
            BigInteger invZ = z.modInverse(P);
            BigInteger affineX = x.multiply(invZ).mod(P);
            BigInteger affineY = y.multiply(invZ).mod(P);
            byte[] out = littleEndian32(affineY);
            if (affineX.testBit(0)) out[31] |= (byte) 0x80;
            return out;
        }
    }
}
