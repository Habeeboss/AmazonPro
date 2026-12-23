const form = document.getElementById('signup-form');
const sendCode = document.getElementById('send-signup-code');
const statusMessage = document.getElementById('signup-code-status');

sendCode.addEventListener('click', async () => {
    const email = form.elements.email;
    if (!email.value || !email.reportValidity()) {
        statusMessage.textContent = 'Enter your email address.';
        return;
    }
    sendCode.disabled = true;
    try {
        const response = await fetch('/api/auth/otp/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email.value, purpose: 'signup' })
        });
        statusMessage.textContent = response.ok ? 'Check your email for a six-digit code.' : 'Could not send a code. Try again later.';
    } catch {
        statusMessage.textContent = 'Could not send a code. Try again later.';
    } finally {
        sendCode.disabled = false;
    }
});
