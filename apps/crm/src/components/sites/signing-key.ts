function pem(type: 'PRIVATE' | 'PUBLIC', der: ArrayBuffer) {
  const body = btoa(String.fromCharCode(...new Uint8Array(der))).match(/.{1,64}/g)!.join('\n')
  return `-----BEGIN ${type} KEY-----\n${body}\n-----END ${type} KEY-----\n`
}

/** Tạo tại trình duyệt. Chỉ gửi publicKey cho signingAction. */
export async function generateSigningKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const [privateKey, publicKey] = await Promise.all([
    crypto.subtle.exportKey('pkcs8', pair.privateKey),
    crypto.subtle.exportKey('spki', pair.publicKey),
  ])
  return { privateKey: pem('PRIVATE', privateKey), publicKey: pem('PUBLIC', publicKey) }
}
