import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, inMemoryPersistence, sendEmailVerification, setPersistence, signInWithEmailAndPassword, signOut, updateProfile } from 'firebase/auth';
import { request } from './api';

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

export async function firebaseSignIn(email: string, password: string, name?: string) {
    if (!auth) throw new Error('Firebase sign-in is unavailable.');
    await setPersistence(auth, inMemoryPersistence);
    try {
        const credential = name
            ? await createUserWithEmailAndPassword(auth, email, password)
            : await signInWithEmailAndPassword(auth, email, password);
        if (name) await updateProfile(credential.user, { displayName: name });
        if (!credential.user.emailVerified) {
            if (name) await sendEmailVerification(credential.user, { url: window.location.origin + '/login' });
            return { needsVerification: true };
        }
        const token = await credential.user.getIdToken();
        await request('/api/auth/firebase', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
        return { needsVerification: false };
    } finally {
        await signOut(auth);
    }
}
