import { describe, it, expect } from 'vitest'
import { parseCoordinates } from './coordinates'

describe('parseCoordinates', () => {
  it('reads what Google Maps copies to the clipboard', () => {
    expect(parseCoordinates('-6.200123, 106.816654')).toEqual({ lat: -6.200123, lng: 106.816654 })
  })

  it('tolerates spaces, no comma, and surrounding brackets', () => {
    expect(parseCoordinates(' (-8.65  115.21) ')).toEqual({ lat: -8.65, lng: 115.21 })
  })

  it('reads a Google Maps URL', () => {
    expect(parseCoordinates('https://www.google.com/maps/@-6.1754,106.8272,17z'))
      .toEqual({ lat: -6.1754, lng: 106.8272 })
  })

  it('rejects anything that is not two numbers in range', () => {
    expect(parseCoordinates('Jakarta')).toBeNull()
    expect(parseCoordinates('-6.2')).toBeNull()
    expect(parseCoordinates('106.8, 200')).toBeNull()
  })
})
