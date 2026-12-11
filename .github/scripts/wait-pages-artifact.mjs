const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: attempt, GITHUB_API_URL: api = 'https://api.github.com' } = process.env
if (!token || !repository || !runId || !attempt) throw new Error('Missing GitHub Actions context')
const name = `github-pages-${runId}-${attempt}`
const endpoint = `${api}/repos/${repository}/actions/runs/${runId}/artifacts?per_page=100&name=${encodeURIComponent(name)}`
for (let n = 0; n < 12; n++) {
  const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } })
  if (!response.ok) throw new Error(`Artifact metadata HTTP ${response.status}`)
  const data = await response.json()
  const matches = data.artifacts.filter(a => a.name === name && !a.expired)
  if (matches.length === 1) { console.log(`Pages artifact ready: ${name}`); process.exit(0) }
  if (matches.length > 1) throw new Error('Ambiguous Pages artifact metadata')
  console.log('Waiting for Pages artifact metadata to become available...')
  await new Promise(resolve => setTimeout(resolve, 5000))
}
throw new Error('Pages artifact metadata did not become available within one minute')
