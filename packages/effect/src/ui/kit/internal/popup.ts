import type * as Component from "../../Component.ts"
import * as Kernel from "../../internal/kernel.ts"
import { segmentOf } from "../../internal/paths.ts"
import * as sharedRun from "../../internal/sharedRun.ts"
import * as View from "../../View.ts"

interface Held {
  // The owner's view when its popup was built: a later view that builds no popup holds nothing.
  readonly view: unknown
  // The paths of the children drawn in the popup, each ending in "/".
  readonly paths: ReadonlyArray<string>
}

const held = new WeakMap<View.Owner, Held>()
const watched = new WeakMap<Kernel.Tree, Set<Kernel.Instance>>()

const collect = (
  nodes: ReadonlyArray<View.Node<any, any>>,
  under: string,
  paths: Array<string>
): void => {
  for (const node of nodes) {
    if (node._tag === "Element") collect(node.children, under, paths)
    else if (node._tag === "Child") paths.push(under + segmentOf(node.component, node.key) + "/")
  }
}

const holds = (owner: Kernel.Instance, reader: Kernel.Instance): boolean => {
  // Only a popup's own kind nests by where it's drawn.
  if (reader.component !== owner.component) return true
  const path = reader.path + "/"
  return held.get(owner)?.paths.some((child) => path.startsWith(child)) === true
}

// Mounted popups below `owner` find their parent again, without remounting.
const rebind = (owner: Kernel.Instance): void => {
  const below = owner.path + "/"
  for (const reader of sharedRun.readers(owner.tree)) {
    if (reader.component["~holds"] !== undefined && reader.path.startsWith(below)) sharedRun.rebind(reader)
  }
}

// A watched owner whose view was built again without its popup holds nothing.
const lapse = (owners: Set<Kernel.Instance>): boolean => {
  let lapsed = false
  for (const owner of owners) {
    if (!owner.closed && held.get(owner)?.view === owner.at?.v) continue
    owners.delete(owner)
    if (owner.closed) continue
    held.delete(owner)
    rebind(owner)
    lapsed = true
  }
  return lapsed
}

const watch = (owner: Kernel.Instance): void => {
  const tree = owner.tree
  let owners = watched.get(tree)
  if (owners === undefined) {
    const made = owners = new Set()
    watched.set(tree, made)
    const work = tree.work
    tree.work = (idle) => work?.(idle) === true || lapse(made)
  }
  owners.add(owner)
}

/**
 * Records the children a popup part's finished builder holds, for every owner with a part on the element.
 *
 * @internal
 */
export const track = <B extends View.ElementBuilder<any, any, any, any>>(node: B): B => {
  const owner = (View.ownFields(node) as View.Owned).owner as Kernel.Instance
  const paths: Array<string> = []
  if (node.content !== undefined) collect(node.content, (Kernel.drawnUnder() ?? owner.path) + "/", paths)
  const was = held.get(owner)
  for (const layer of node.owned) {
    held.set(layer.owner, { view: (layer.owner as Kernel.Instance).at?.v, paths })
  }
  if (owner.rendered === undefined) {
    // A story's owner isn't mounted.
    if (was === undefined && owner.tree !== undefined) watch(owner)
  } else if (was === undefined) {
    watch(owner)
    rebind(owner)
  } else if (was.paths.length !== paths.length || paths.some((path, index) => path !== was.paths[index])) {
    rebind(owner)
  }
  return node
}

/**
 * Makes a component's parent the nearest one whose popup it's drawn in, not the nearest one above it.
 *
 * @internal
 */
export const nests = <C extends Component.Headless.Any>(component: C): C =>
  Object.defineProperty(component, "~holds", { value: holds })
