// @vitest-environment happy-dom
import { layerComponents, renderLayerPage } from '@crab-shack/platform-web/test'
import { describe, expect, it } from 'vitest'
import { JIRA_CONNECTION_TYPE } from '../../src/wire'

const iconName = async (plugins: boolean) => {
  const page = await renderLayerPage(layerComponents().ConnectionsIcon!, { props: { type: JIRA_CONNECTION_TYPE }, plugins })
  const name = page.find('[data-ui="UIcon"]').attributes('name')
  page.unmount()
  return name
}

describe('the Jira layer', () => {
  it('registers the icon the shell shows beside the connection type wherever it is listed', async () => {
    expect(await iconName(false)).toBe('i-lucide-plug')
    expect(await iconName(true)).toBe('i-lucide-square-kanban')
  })
})
