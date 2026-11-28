// The ONE SMS of an offline fare: "PSJ <unidad> <k> <firma>" to the messaging provider (paid from the phone's saldo).
// Pure: limits + the sms: URI the native composer opens (works with no mobile data).
export const SMS_MAX = 160

/** Our alphabet is ASCII letters, digits and space: all in the GSM-7 basic set, so 1 char = 1 septet. */
export const isGsm7Safe = (s: string) => /^[A-Za-z0-9 -]*$/.test(s)

/** One single-part SMS: GSM-7 safe and at most 160 characters. */
export const fitsOneSms = (s: string) => isGsm7Safe(s) && s.length <= SMS_MAX

/** Android/iOS native composer link with the body pre-filled. */
export function smsUri(number: string, body: string): string {
  const n = String(number ?? '').replace(/[^0-9+]/g, '')
  return `sms:${n}?body=${encodeURIComponent(body)}`
}
