const modal = document.getElementById('modal');
const openers = ['loginOpen','heroLogin','ctaLogin'];
openers.forEach(id => document.getElementById(id)?.addEventListener('click', () => modal.classList.add('show')));
document.getElementById('closeModal').addEventListener('click', () => modal.classList.remove('show'));
modal.addEventListener('click', e => { if (e.target === modal) modal.classList.remove('show'); });
document.getElementById('year').textContent = new Date().getFullYear();

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const message = document.getElementById('loginMessage');
  message.textContent = 'Signing in…';
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({
        email: document.getElementById('email').value,
        password: document.getElementById('password').value
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || 'Unable to sign in.');
    sessionStorage.setItem('mentor_token', data.token);
    sessionStorage.setItem('mentor_user', JSON.stringify(data.user));
    message.style.color = '#18794e';
    message.textContent = 'Login successful. Student dashboard is the next module to enable.';
  } catch (err) {
    message.style.color = '#b33';
    message.textContent = err.message || 'Network error. Please try again.';
  }
});
