import { getAuth } from 'firebase-admin/auth'

/** Sign-in accounts for the tests, in the Auth emulator only. */
const auth = getAuth
export const clearAccounts = () => fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/demo-swovel/accounts`, { method: 'DELETE' })
export async function googleAccount(uid: string, email = `${uid}@example.test`) {
  const { errors } = await auth().importUsers([{ uid, email, emailVerified: true, providerData: [{ uid, email, providerId: 'google.com' }] }])
  if (errors.length) throw errors[0].error
}
