// Same-origin POST so the browser includes the original SameSite=Lax pending cookie.
const response = window.location.hash.slice(1)
window.history.replaceState(null, '', window.location.pathname)
if (response) {
  const form = document.getElementById('flow-signin-return')
  form.elements.namedItem('response').value = response
  form.submit()
}
