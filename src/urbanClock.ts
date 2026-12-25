type SiteState = { time: number; rate: number }

/** Independent playback clock for each hypothetical urban replay site. */
export class UrbanClock {
  time = 0
  end = 0
  rate = 1
  playing = false
  site = ''
  private readonly states = new Map<string, SiteState>()

  select(site: string, end: number, start: number, rate: number, instant?: number): void {
    if (typeof site !== 'string' || site.trim() === '') throw new TypeError('site deve essere una stringa non vuota')
    this.checkNumber(end, 'end')
    this.checkNumber(start, 'start')
    this.checkNumber(rate, 'rate')
    if (end <= 0) throw new RangeError('end deve essere maggiore di zero')
    if (start < 0 || start > end) throw new RangeError('start deve essere compreso tra 0 ed end')
    if (rate <= 0) throw new RangeError('rate deve essere maggiore di zero')
    if (instant !== undefined) {
      this.checkNumber(instant, 'instant')
      if (instant < 0 || instant > end) throw new RangeError('instant deve essere compreso tra 0 ed end')
    }

    if (this.site) this.states.set(this.site, { time: this.time, rate: this.rate })
    const previous = this.states.get(site)
    this.site = site
    this.end = end
    this.time = instant ?? previous?.time ?? start
    this.rate = previous?.rate ?? rate
    this.states.set(site, { time: this.time, rate: this.rate })
  }

  seek(s: number): void {
    this.checkNumber(s, 's')
    this.time = Math.max(0, Math.min(this.end, s))
    if (this.site) this.states.set(this.site, { time: this.time, rate: this.rate })
  }

  toggle(yes: boolean): void {
    if (typeof yes !== 'boolean') throw new TypeError('yes deve essere booleano')
    if (yes && this.end > 0 && this.time >= this.end) this.seek(0)
    this.playing = yes
  }

  advance(dt: number, ready: boolean): number {
    this.checkNumber(dt, 'dt')
    if (dt < 0) throw new RangeError('dt non può essere negativo')
    if (typeof ready !== 'boolean') throw new TypeError('ready deve essere booleano')
    if (this.playing && ready && this.end > 0) {
      this.time = Math.min(this.end, this.time + dt * this.rate)
      if (this.time >= this.end) this.playing = false
      if (this.site) this.states.set(this.site, { time: this.time, rate: this.rate })
    }
    return this.time
  }

  reset(): void {
    this.time = 0
    this.playing = false
    if (this.site) this.states.set(this.site, { time: 0, rate: this.rate })
  }

  private checkNumber(value: number, name: string): void {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} deve essere un numero finito`)
  }
}

/** Readable timeline ticks with four to eight equal segments. */
export function urbanTicks(end: number): number[] {
  if (!Number.isFinite(end) || end <= 0) throw new RangeError('end deve essere finito e maggiore di zero')
  if (end % 240 === 0) return [0, end / 4, end / 2, 3 * end / 4, end]
  const raw = end / 6
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const normalized = raw / magnitude
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10
  let step = nice * magnitude
  let segments = Math.ceil(end / step)
  while (segments < 4) { step /= 2; segments = Math.ceil(end / step) }
  while (segments > 8) { step *= 2; segments = Math.ceil(end / step) }
  const ticks: number[] = []
  for (let value = 0; value < end; value += step) ticks.push(value)
  ticks.push(end)
  return ticks
}
