describe('Space weather dashboard', () => {
  it('shows observed and forecast Kp values', () => {
    const time = '2026-01-01T00:00:00Z'
    const forecastTime = '2026-01-01T03:00:00Z'
    const responses = {
      '/api/live': {
        env: {
          time, kp: 3.25, ap: 14, f107: 120, f107a: 120, xray_flux: null, proton_pfu: null,
          electron_pfu: null, sw_speed: null, sw_density: null, bz: null, source: 'Test fixture',
        },
        scales: { G: 0, R: null, S: null },
        overall: { severity: 0, level: 'LOW' },
        missions: [],
        assets: [],
        brief: '',
        outlook: { peak_kp: 5.33, peak_time: forecastTime, lead_hours: 3, source: 'Test fixture', days: [] },
        forecast_peak: null,
        kp_series: [
          { time, kp: 3.25, kind: 'observed' },
          { time: forecastTime, kp: 5.33, kind: 'forecast' },
        ],
      },
      '/api/missions': { generated_at: time, missions: [], thresholds: [] },
      '/api/sources': { noaa: [], launch: [] },
      '/api/replay/starlink-2022': { id: 'starlink-2022', annotations: [], steps: [] },
      '/api/coa/replay/starlink-2022': { status: 'not_applicable', coas: [] },
      '/api/assets': [],
      '/api/events': [],
      '/api/decisions': [],
      '/api/alerts': [],
      '/api/launches': [],
      '/api/recent-objects': [],
      '/api/history/range': { start: null, end: null },
    }
    for (const [path, body] of Object.entries(responses)) {
      cy.intercept('GET', path, { body })
    }

    cy.visit('/')
    cy.contains('h1', 'Space Weather (and Object) Impact Modeling').should('be.visible')
    cy.contains('.conditions .stat-l', /^Kp$/)
      .parent().find('.stat-v').should('be.visible').and('have.text', '3.25')
    cy.contains('button', 'Live (NOAA)').click()
    cy.contains('.kpi .stat-l', 'Forecast peak Kp')
      .parent().find('.stat-v').should('be.visible').and('have.text', '5.33')
  })
})
