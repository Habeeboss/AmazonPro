import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, inMemoryPersistence, setPersistence, signInWithCustomToken, signOut } from 'firebase/auth';
import { request, send } from './api';

const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID
};

export const firebaseEnabled = Boolean(config.apiKey && config.projectId);
const auth = firebaseEnabled ? getAuth(initializeApp(config)) : null;
if (auth && import.meta.env.DEV && import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL) {
    connectAuthEmulator(auth, import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL, { disableWarnings: true });
}

export async function firebaseSignIn(email: string, code: string, name?: string) {
    if (!auth) throw new Error('Firebase sign-in is unavailable.');
    await setPersistence(auth, inMemoryPersistence);
    try {
        const { token } = await send<{ token: string }>('/api/auth/otp/firebase', { email, code, name });
        const credential = await signInWithCustomToken(auth, token);
        const idToken = await credential.user.getIdToken();
        await request('/api/auth/firebase', { method: 'POST', headers: { Authorization: 'Bearer ' + idToken } });
    } finally {
        await signOut(auth);
    }
}
