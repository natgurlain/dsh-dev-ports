import { describe, expect, it } from 'vitest'
import { describePorts, dns, ownerOf, resolveProject } from '../src/registry.ts'
import type { Registry } from '../src/registry.ts'
import { Machine } from './support.ts'

const projects: Registry['projects'] = {
  seraph: { path: '~/repos/seraph', services: { web: 3001, api: 8004, preview: 6100 }, block: [6100, 6109] },
  leitro: { path: '~/repos/leitro', block: [3100, 3499], match: ['leitro'], services: {} },
  waveview: { path: '~/ws/default/waveview', block: [5100, 5499], match: ['wv-review'], services: {} },
  'open-webui': { path: '', match: ['open-webui'], services: { web: 8080 } },
  godsview: { path: '~/repos/godsview', services: { web: 4317 } },
}

function machine() {
  const m = new Machine({ projects })
  return { m, resolve: (path: string) => resolveProject(m.registry, path, m.home) }
}

describe('finding the workspace\'s project', () => {
  it('finds the project whose folder holds the workspace', () => {
    const { m, resolve } = machine()
    m.folder('repos/seraph', { git: true })
    expect(resolve(m.folder('repos/seraph'))).toEqual({ kind: 'found', project: 'seraph', how: 'path', copy: false })
    expect(resolve(m.folder('repos/seraph/packages/web'))).toEqual({ kind: 'found', project: 'seraph', how: 'path', copy: false })
  })

  it('takes the deepest project when folders are nested', () => {
    const { m } = machine()
    const registry = { projects: { ...projects, inner: { path: '~/repos/seraph/tools/inner', services: {} } } }
    expect(resolveProject(registry, m.folder('repos/seraph/tools/inner/src'), m.home)).toMatchObject({ project: 'inner' })
  })

  it('knows a worktree inside the project, and one elsewhere made from it, as copies', () => {
    const { m, resolve } = machine()
    m.folder('repos/seraph', { git: true })
    expect(resolve(m.folder('repos/seraph/.claude/worktrees/fix-nav'))).toEqual({ kind: 'found', project: 'seraph', how: 'path', copy: true })
    const outside = m.folder('wt/seraph-fix', { worktreeOf: 'repos/seraph' })
    expect(resolve(outside)).toEqual({ kind: 'found', project: 'seraph', how: 'checkout', copy: true })
  })

  it('uses a project\'s match words only for whole folder names', () => {
    const { m, resolve } = machine()
    expect(resolve(m.folder('elsewhere/wv-review'))).toMatchObject({ kind: 'found', project: 'waveview', how: 'match' })
    // Another repository whose name only starts with a project's word is another project.
    expect(resolve(m.folder('repos/leitro-promo-video', { git: true }))).toMatchObject({ kind: 'missing', name: 'leitro-promo-video' })
  })

  it('uses a project of the same name that has no folder', () => {
    const { m, resolve } = machine()
    const registry = { projects: { ...projects, keel: { path: '', services: { web: 7120 } } } }
    expect(resolveProject(registry, m.folder('code/keel', { git: true }), m.home)).toMatchObject({ kind: 'found', project: 'keel', how: 'name' })
    expect(resolve(m.folder('code/open-webui'))).toMatchObject({ kind: 'found', project: 'open-webui' })
  })

  it('never takes a project of the same name that lives in another folder', () => {
    const { m, resolve } = machine()
    expect(resolve(m.folder('clones/godsview', { git: true }))).toMatchObject({ kind: 'refused', name: 'godsview', nameTaken: true })
  })

  it('names a missing project after its repository, from any folder inside it', () => {
    const { m, resolve } = machine()
    const root = m.folder('repos/My App', { git: true })
    expect(resolve(m.folder('repos/My App/src/lib'))).toEqual({ kind: 'missing', name: 'my-app', root })
  })

  it('does not register the home folder or a folder that holds other projects', () => {
    const { m, resolve } = machine()
    expect(resolve(m.home)).toMatchObject({ kind: 'refused', nameTaken: false })
    expect(resolve(m.folder('repos'))).toMatchObject({ kind: 'refused', nameTaken: false })
    expect(resolve(m.folder('ws/default'))).toMatchObject({ kind: 'refused', nameTaken: false })
  })
})

describe('ports', () => {
  it('knows who has a port', () => {
    const registry = { projects }
    expect(ownerOf(registry, 3001)).toBe('seraph')
    expect(ownerOf(registry, 6105)).toBe('seraph')
    expect(ownerOf(registry, 3333)).toBe('leitro')
    expect(ownerOf(registry, 5600)).toBeUndefined()
  })

  it('describes a project\'s ports', () => {
    expect(describePorts(projects.seraph!)).toBe('6100-6109 and 3001 and 8004')
    expect(describePorts(projects.godsview!)).toBe('4317')
    expect(describePorts({ services: {} })).toBe('none yet')
  })

  it('makes labels as the dev command does', () => {
    expect(dns('My App_2')).toBe('my-app-2')
    expect(dns('---')).toBe('x')
  })
})
