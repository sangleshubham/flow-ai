export const ECLIPSE_DURATION = 1750

// All coordinates are CSS pixels. Only the short-lived trails use a canvas.
export function animateEclipse(
  canvas: HTMLCanvasElement,
  sun: HTMLElement,
  dark: boolean,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const { width, height } = canvas.getBoundingClientRect()
  const disc = sun.getBoundingClientRect()
  if (!width || !height || !disc.width) return
  const x = disc.left + disc.width / 2
  const y = disc.top + disc.height / 2
  const radius = disc.width / 2
  const area = width * height
  // Bound fill cost on high-DPI phones and large monitors.
  const scale = Math.min(
    window.devicePixelRatio,
    2,
    Math.sqrt(2_200_000 / area),
  )
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
  ctx.lineCap = 'round'

  // Pick each star's resting place first so the spiral fills even a tall screen.
  const count = Math.min(1500, 220 + Math.round(area / 1040))
  const diagonal = Math.hypot(width, height)
  const arm = (Math.PI * 2) / 5
  const stars = Array.from({ length: count }, () => {
    const dx = (Math.random() - 0.5) * width
    const dy = (Math.random() - 0.5) * height
    const angle = Math.atan2(dy, dx)
    const reach = Math.hypot(dx, dy)
    // Gather the initial sparks in five gently curved streams at the sun.
    const offset = Math.round(angle / arm) * arm - angle
    const twist = offset * 0.9 + (reach * 4) / diagonal
    const size = Math.random() ** 2
    return { angle, reach, twist, size, delay: Math.random() * 0.12 }
  })

  // Move the centre of the orbit from the switch to the middle of the page.
  // Sampling the same path twice gives each meteor its own velocity and tail.
  const point = (star: typeof stars[number], u: number) => {
    const spread = (u * u * (3 - 2 * u)) ** 1.5
    const r = radius + (star.reach - radius) * spread
    const angle = star.angle + star.twist * (1 - spread) + 4.6 * (1 - u) ** 2
    return {
      x: x + (width / 2 - x) * spread + r * Math.cos(angle),
      y: y + (height / 2 - y) * spread + r * Math.sin(angle),
    }
  }

  const flare = ctx.createRadialGradient(
    x + radius,
    y,
    0,
    x + radius,
    y,
    radius * 4,
  )
  flare.addColorStop(0, '#ffffec')
  flare.addColorStop(0.08, '#ffd789e6')
  flare.addColorStop(0.35, '#ffa44455')
  flare.addColorStop(1, '#ff914000')

  const start = performance.now()
  let frame: number
  const draw = (now: number) => {
    ctx.clearRect(0, 0, width, height)
    const elapsed = now - start
    if (elapsed >= ECLIPSE_DURATION) return
    frame = requestAnimationFrame(draw)
    // Reverse the same orbit on the way to light mode.
    const time = dark ? elapsed : ECLIPSE_DURATION - elapsed
    const age = (time - 190) / (ECLIPSE_DURATION - 190)
    if (age <= 0) return

    for (const star of stars) {
      const t = (age - star.delay) / (1 - star.delay)
      if (t <= 0) continue
      const u = Math.min(1, t / 0.63)
      const head = point(star, u)
      const bright = star.size > 0.55
      let color = bright ? '#f5faff' : '#a7c6fc'
      if (!dark && t < 0.64) color = bright ? '#ed722c' : '#ffb046'
      else if (t < 0.35) color = bright ? '#ffefb3' : '#ffad53'
      else if (t < 0.52) color = bright ? '#ffd6a6' : '#fa8067'

      const alpha =
        Math.min(1, t * 22, (1 - age) * 4) * (0.45 + star.size * 0.55)
      ctx.fillStyle = color
      ctx.globalAlpha = alpha
      if (u < 1) {
        const lag = 0.006 + 0.012 * star.size
        const tail = point(
          star,
          dark ? Math.max(0, u - lag) : Math.min(1, u + lag),
        )
        const dx = tail.x - head.x
        const dy = tail.y - head.y
        ctx.lineWidth = 0.48 + star.size * 0.85
        ctx.strokeStyle = color
        ctx.beginPath()
        ctx.moveTo(head.x, head.y)
        ctx.lineTo(head.x + dx * 0.43, head.y + dy * 0.43)
        ctx.stroke()
        ctx.globalAlpha = alpha * 0.4
        ctx.lineTo(tail.x, tail.y)
        ctx.stroke()
      }
      // Let the longest trails resolve to a few brighter glints.
      ctx.globalAlpha = alpha
      ctx.beginPath()
      ctx.arc(head.x, head.y, 0.44 + star.size * 0.75, 0, 2 * Math.PI)
      ctx.fill()
      if (star.size > 0.9) {
        const glow = ctx.createRadialGradient(
          head.x,
          head.y,
          0,
          head.x,
          head.y,
          9,
        )
        glow.addColorStop(0, color + 'aa')
        glow.addColorStop(0.4, color + '22')
        glow.addColorStop(1, color + '00')
        ctx.fillStyle = glow
        ctx.fillRect(head.x - 9, head.y - 9, 18, 18)
      }
    }

    // Leave the silhouette of the moon visible through the star field.
    ctx.globalCompositeOperation = 'destination-out'
    ctx.globalAlpha = 1
    ctx.fillStyle = '#000'
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = Math.max(0, 1 - Math.abs(age - 0.12) * 7)
    ctx.fillStyle = flare
    ctx.fillRect(x - 3 * radius, y - 4 * radius, 8 * radius, 8 * radius)
  }
  frame = requestAnimationFrame(draw)
  return () => {
    cancelAnimationFrame(frame)
    ctx.clearRect(0, 0, width, height)
  }
}
