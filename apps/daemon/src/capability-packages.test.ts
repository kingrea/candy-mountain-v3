import { fileURLToPath } from 'node:url'
import { capabilityPackageProblems, kindOf, workspacePackages, workspaceRoot } from '@crab-shack/platform-config/package-boundaries'
import { describe, expect, it } from 'vitest'
import { capabilityDefinitions, DEFINITIONS } from './definitions'
import { CANDY_MOUNTAIN } from './candy-mountain'

const root = workspaceRoot(fileURLToPath(import.meta.url))!
const packages = workspacePackages(root)
const daemon = packages.get('@candy-mountain/daemon')!
// The capability packages installed from the registry, and any the workspace holds.
const problems = capabilityPackageProblems(packages, { daemon, listed: Object.keys(DEFINITIONS), definitions: capabilityDefinitions(), connectionTypes: CANDY_MOUNTAIN.connectionTypes })

/** The lint allows what package.json lists; the runtime starts declared providers. They must agree. */
describe('capability packages', () => {
  it('live, in the workspace, in packages/plugin-<id> or packages/connection-<id> after their name, and expose one root entry', () => {
    expect(problems.placement).toEqual([])
  })

  it('can be found among the installed packages for every capability dependency of the daemon', () => {
    const dependencies = daemon.dependencies.filter(name => kindOf(name) === 'capability')
    expect(dependencies.length).toBeGreaterThan(0)
    expect(dependencies.filter(name => !packages.has(name))).toEqual([])
  })

  it('are each listed by the daemon in DEFINITIONS and in its dependencies, never in one without the other', () => {
    expect(problems.registration).toEqual([])
  })

  it('declare the same capability needs in package.json and in their definitions', () => {
    expect(problems.dependencies).toEqual([])
  })

  it('state the SDK major they target as the same major in a package.json peer range and in the definition, which names the package', () => {
    expect(problems.sdk).toEqual([])
  })

  it('bring connection types only from connection- packages, each without a manifest and bringing the type named by its id', () => {
    expect(problems.kind).toEqual([])
  })
})
