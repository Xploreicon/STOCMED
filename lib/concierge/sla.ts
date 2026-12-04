export interface ServiceDay {
  iso_weekday: number
  is_open: boolean
  opens_at: string
  closes_at: string
  next_day_callback_by: string
}

const localClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

function seconds(value: string) {
  const [hours, minutes, seconds = 0] = value.split(':').map(Number)
  return hours * 3600 + minutes * 60 + seconds
}

export function conciergeDeadline(now: Date, schedule: ServiceDay[]) {
  const local = Object.fromEntries(localClock.formatToParts(now).map(part => [part.type, part.value]))
  const midnight = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day))
  const time = seconds(`${local.hour}:${local.minute}:${local.second}`)
  const weekday = (date: Date) => date.getUTCDay() || 7
  const dayAt = (offset: number) => new Date(midnight + offset * 86_400_000)
  const today = schedule.find(day => day.iso_weekday === weekday(dayAt(0)) && day.is_open)
  if (today && time >= seconds(today.opens_at) && time < seconds(today.closes_at)) {
    return { dueAt: new Date(now.getTime() + 3_600_000), withinHours: true }
  }
  for (let offset = 0; offset <= 7; offset++) {
    const date = dayAt(offset)
    const day = schedule.find(candidate => candidate.iso_weekday === weekday(date) && candidate.is_open)
    if (!day || (offset === 0 && time >= seconds(day.opens_at))) continue
    const datePart = date.toISOString().slice(0, 10)
    return { dueAt: new Date(`${datePart}T${day.next_day_callback_by}+01:00`), withinHours: false }
  }
  throw new Error('No concierge service day is configured')
}
