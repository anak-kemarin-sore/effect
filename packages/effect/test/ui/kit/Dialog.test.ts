import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Component, type Mount, UiSchema, View } from "effect/ui"
import { Html, HtmlServer } from "effect/ui/html"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Dialog, type DialogEvents, type DialogProps, DialogTrigger, PreviewCard } from "effect/ui/kit"
import { Locator, Scene, TestHost } from "effect/ui/testing"
import { declared } from "./utils/style.ts"

type Parts = Component.Headless.Parts<typeof Dialog>
type H = View.Helper<never, DialogProps> & View.Tags<Html.Elements, never>

// Every part, with a consumer value for each attribute the dialog owns, so
// a test sees the dialog's win.
const standIn = {
  elements: Html,
  view: (dialog: Parts, h: H) =>
    h.div(
      dialog.trigger(
        h.button.class("open").attrs({
          "aria-expanded": "mixed",
          "data-popup-open": ""
        } as Record<string, string>)
      ).children(
        "Open"
      ),
      dialog.trigger(h.button.attr("id", "other")).children("Other"),
      dialog.portal(
        h.div.attrs({ id: "mine", style: "z-index:2;width:100%;height:100%" })
      )?.children(
        dialog.backdrop(
          h.div.class("backdrop").attrs({ role: "none", "data-closed": "" })
        ),
        dialog.viewport(h.div.class("viewport").attr("data-nested", ""))
          .children(
            dialog.popup(
              h.div.class("popup").attrs({
                "data-open": "",
                tabindex: "0",
                "aria-describedby": "extra"
              })
            ).children(
              dialog.title(h.h2.attr("id", "heading")).children("Settings"),
              dialog.description(h.p).children("For this workspace."),
              dialog.initialFocus(h.input),
              dialog.close(h.button.class("shut")).children("Close")
            )
          )
      ),
      dialog.finalFocus(h.button.class("next")).children("Next")
    )
}

const trigger = Locator.text("Open", { exact: true })
const close = Locator.text("Close", { exact: true })
const portal = Locator.attr("data-dialog-portal")
const popup = Locator.attr("class", "popup")
const viewport = Locator.attr("class", "viewport")
const backdrop = Locator.attr("class", "backdrop")
const layer = Locator.attr("data-dialog-blocker")

type TrackDialog = Mount.Issued<unknown, never, never, unknown>
type Rendered = { readonly get: (locator: Locator.Locator) => Locator.Node }
// The portal's mount is private, so a test reads it off the rendered element.
const tracked = (scene: Rendered): TrackDialog =>
  (scene.get(portal) as unknown as View.Element<unknown>).owned?.find((layer) => layer.mount !== undefined)
    ?.mount as unknown as TrackDialog
// A message the mount sends, as its Stream would.
const sent = (tag: string, fields: object = {}) => ({ _tag: tag, ...fields }) as never

// The plain values the parts carry now.
const partsOf = (
  scene: { readonly parts: (f: (dialog: Parts) => void) => unknown }
): Parts => {
  let parts: Parts | undefined
  scene.parts((dialog) => {
    parts = dialog
  })
  return parts!
}

const dismissed = (reason: string) => ({ _tag: "RequestedClose", reason }) as DialogEvents

describe("Dialog", () => {
  it.effect("remembers the trigger that opened it, and only that one asks to close it", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(Dialog, { open: false }, standIn)
      const other = Locator.text("Other", { exact: true })
      assert.isUndefined(scene.query(portal))
      assert.deepInclude(scene.get(trigger).attrs, {
        type: "button",
        "aria-haspopup": "dialog",
        "aria-expanded": "false",
        class: "open"
      })
      assert.isUndefined(scene.get(trigger).attrs?.["aria-controls"])
      assert.isUndefined(scene.get(trigger).attrs?.["data-popup-open"])
      assert.isString(scene.get(trigger).attrs?.id)
      assert.strictEqual(scene.get(other).attrs?.id, "other")
      scene.click(trigger).emitted({ _tag: "RequestedOpen", triggerId: null })
      assert.isNull(partsOf(scene).openMethod)
      scene.props({ open: true })
      scene.expectMount(tracked(scene))
      assert.strictEqual(partsOf(scene).openMethod, "mouse")
      const id = scene.get(popup).attrs?.id
      assert.isString(id)
      assert.deepInclude(scene.get(trigger).attrs, {
        "aria-expanded": "true",
        "aria-controls": id,
        "data-popup-open": ""
      })
      assert.deepInclude(scene.get(other).attrs, { "aria-expanded": "false" })
      scene.click(other).emitted({ _tag: "RequestedOpen", triggerId: "other" })
      assert.deepInclude(scene.get(other).attrs, {
        "aria-expanded": "true",
        "aria-controls": id
      })
      assert.strictEqual(partsOf(scene).triggerId, "other")
      assert.strictEqual(scene.get(trigger).attrs?.["aria-expanded"], "false")
      // Enter or Space on the trigger is a click with no pointer.
      scene.fire(other, "click", { button: 0, x: 0, y: 0, pointerType: "" })
        .emitted(dismissed("trigger-press"))
      assert.strictEqual(partsOf(scene).closeMethod, "keyboard")
      scene.props({
        open: true,
        triggerId: scene.get(trigger).attrs?.id ?? null
      })
      scene.expectMount(tracked(scene))
      assert.strictEqual(scene.get(trigger).attrs?.["aria-expanded"], "true")
      assert.strictEqual(scene.get(other).attrs?.["aria-expanded"], "false")
      scene.props({ open: false })
      assert.isNull(partsOf(scene).openMethod)
    }))

  it.effect("labels the popup with the drawn title and description, and draws a layer for a modal", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(
        Dialog,
        { open: true, openMethod: "touch" },
        standIn
      )
      scene.expectMount(tracked(scene))
      assert.strictEqual(partsOf(scene).openMethod, "touch")
      assert.deepInclude(scene.get(portal).props, { popoverOpen: true })
      scene.mounted(tracked(scene), sent("ShowedPortal"))
      const dialog = scene.get(portal)
      assert.deepInclude(dialog.props, { popoverOpen: true })
      assert.strictEqual(dialog.attrs?.popover, "manual")
      const labelled = scene.get(popup).attrs
      assert.deepInclude(labelled, {
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "heading"
      })
      assert.strictEqual(scene.get(Locator.tag("h2")).attrs?.id, "heading")
      // A token list keeps the consumer's tokens.
      assert.strictEqual(
        labelled?.["aria-describedby"],
        "extra " + scene.get(Locator.tag("p")).attrs?.id
      )
      assert.deepInclude(declared(dialog.attrs?.style), {
        "z-index": "2",
        width: "100%",
        height: "100%",
        position: "fixed",
        inset: "0"
      })
      assert.deepInclude(scene.get(layer).attrs, { role: "presentation" })
      assert.isUndefined(scene.get(layer).attrs?.inert)
      assert.match(
        scene.get(layer).attrs?.style ?? "",
        /^position:fixed;inset:0;z-index:-2;user-select:none/
      )
      assert.deepInclude(scene.get(backdrop).attrs, {
        role: "presentation",
        "data-open": "",
        "data-starting-style": "",
        style: "user-select:none;-webkit-user-select:none"
      })
      assert.isUndefined(scene.get(backdrop).attrs?.["data-closed"])
      assert.isUndefined(scene.get(backdrop).attrs?.["data-ending-style"])
      assert.deepInclude(scene.get(viewport).attrs, { role: "presentation" })
      assert.isUndefined(scene.get(viewport).attrs?.style)
      assert.deepInclude(scene.get(popup).attrs, {
        tabindex: "-1",
        style: "--nested-dialogs:0"
      })
      assert.isUndefined(scene.get(viewport).attrs?.["data-nested"])
      assert.strictEqual(scene.get(close).attrs?.type, "button")
      assert.strictEqual(scene.get(Locator.tag("input")).attrs?.autofocus, "")
      assert.strictEqual(
        scene.get(Locator.text("Next", { exact: true })).attrs
          ?.["data-final-focus"],
        labelled?.id
      )
    }))

  it.effect("names no title or description that isn't drawn", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(Dialog, { open: true }, {
        elements: Html,
        view: (dialog: Parts, h: H) =>
          h.div(
            dialog.portal(h.div)?.children(
              dialog.popup(
                h.div.class("popup").attr("aria-labelledby", "outside")
              )
            )
          )
      })
      scene.expectMount(tracked(scene))
      assert.strictEqual(
        scene.get(popup).attrs?.["aria-labelledby"],
        "outside"
      )
      assert.isUndefined(scene.get(popup).attrs?.["aria-describedby"])
    }))

  it.effect("reports close methods and ignores outside dismissal when disabled", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(Dialog, { open: true }, standIn)
      scene.expectMount(tracked(scene))
      scene.mounted(tracked(scene), sent("PressedEscape")).emitted(
        dismissed("escape-key")
      )
      scene.fire(close, "click", {
        button: 0,
        x: 0,
        y: 0,
        pointerType: "touch"
      })
        .emitted(dismissed("close-press"))
      assert.strictEqual(partsOf(scene).closeMethod, "touch")
      scene.mounted(
        tracked(scene),
        sent("PressedOutside", { pointerType: "pen" })
      )
        .emitted(dismissed("outside-press"))
      assert.strictEqual(partsOf(scene).closeMethod, "pen")
      // With pointer dismissal off, neither a press outside nor focus leaving does.
      scene.props({ open: true, modal: false, disablePointerDismissal: true })
      scene.expectMount(tracked(scene))
        .mounted(
          tracked(scene),
          sent("PressedOutside", { pointerType: "mouse" })
        )
        .mounted(tracked(scene), sent("FocusedOutside"))
      assert.deepStrictEqual(scene.current.emitted, [])
    }))

  for (const topLayer of [true, false]) {
    it.effect(`opens and closes in HtmlPlay with topLayer: ${topLayer}`, () =>
      Effect.gen(function*() {
        const Msg = UiSchema.TaggedEnum({ Opened: {}, Closed: {} })
        const Settings = Html.component({
          name: "Settings",
          model: Schema.Boolean,
          message: Msg
        }).make({
          init: () => false,
          update: { Opened: () => true, Closed: () => false },
          view: (h, open) =>
            Dialog(h, {
              props: { open, topLayer },
              onEmit: {
                RequestedOpen: () => Msg.Opened(),
                RequestedClose: () => Msg.Closed(),
                Settled: () => undefined
              },
              view: (dialog) =>
                h.div(
                  dialog.trigger(h.button).children("Settings"),
                  dialog.portal(h.div)?.children(
                    dialog.popup(h.div).children(
                      dialog.title(h.h2).children("Settings"),
                      dialog.close(h.button).children("Close")
                    )
                  )
                )
            })
        })
        const play = yield* HtmlPlay.make(Settings, {})
        const settings = HtmlLocator.role("button", { name: "Settings" })
        yield* play.click(settings)
        yield* play.expect(HtmlLocator.role("dialog", { name: "Settings" }))
          .toExist()
        yield* play.click(HtmlLocator.role("button", { name: "Close" }))
        yield* play.expect(settings).toHaveAttribute("aria-expanded", "false")
      }).pipe(Effect.provide(TestHost.layer())))
  }

  it.effect("without mounts, a backdrop click asks to close, but not a click in a popup the backdrop holds", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(Dialog, { open: true }, {
        elements: Html,
        view: (dialog: Parts, h: H) =>
          h.div(
            dialog.portal(h.div)?.children(
              dialog.backdrop(h.div.class("backdrop"))?.children(
                dialog.popup(h.div.class("popup"))
              )
            )
          )
      })
      scene.expectMount(tracked(scene))
        .click(popup).expectIgnored()
        .click(backdrop).emitted(dismissed("outside-press"))
    }))

  it.effect("reports transition state and waits for holdExit to be released before settling", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(Dialog, { open: true }, standIn)
      scene.expectMount(tracked(scene))
      assert.strictEqual(partsOf(scene).transitionStatus, "starting")
      scene.mounted(tracked(scene), sent("ShowedPortal")).mounted(
        tracked(scene),
        sent("RenderedFirstFrame")
      )
      assert.isNull(partsOf(scene).transitionStatus)
      for (const part of [backdrop, viewport, popup]) {
        assert.strictEqual(scene.get(part).attrs?.["data-open"], "")
        assert.isUndefined(scene.get(part).attrs?.["data-starting-style"])
      }
      scene.expectMount(tracked(scene))
        .mounted(tracked(scene), sent("FinishedTransition", { open: true }))
        .emitted({ _tag: "Settled", open: true })

      scene.props({ open: false, holdExit: true })
      scene.expectMount(tracked(scene))
      assert.strictEqual(scene.get(portal).props?.popoverOpen, true)
      assert.strictEqual(partsOf(scene).transitionStatus, "ending")
      assert.isTrue(partsOf(scene).mounted)
      for (const part of [backdrop, viewport, popup]) {
        assert.deepInclude(scene.get(part).attrs, {
          "data-closed": "",
          "data-ending-style": ""
        })
        assert.isUndefined(scene.get(part).attrs?.["data-open"])
      }
      assert.strictEqual(scene.get(layer).attrs?.inert, "")
      assert.match(
        scene.get(backdrop).attrs?.style ?? "",
        /pointer-events:none$/
      )
      assert.strictEqual(
        scene.get(viewport).attrs?.style,
        "pointer-events:none"
      )
      // Its animations ending doesn't end the exit.
      scene.mounted(tracked(scene), sent("FinishedTransition", { open: false }))
      assert.deepStrictEqual(scene.current.emitted, [])
      // Let go, the mount waits for them again, and then it ends.
      scene.props({ open: false, holdExit: false })
      scene.expectMount(tracked(scene))
      // An opening animation that finishes late must not settle this exit.
      scene.mounted(tracked(scene), sent("FinishedTransition", { open: true }))
      assert.deepStrictEqual(scene.current.emitted, [])
      scene.mounted(tracked(scene), sent("FinishedTransition", { open: false }))
        .emitted({ _tag: "Settled", open: false })
      assert.isUndefined(scene.query(portal))
    }))

  it.effect("keepMounted leaves a hidden portal with an inert layer", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(
        Dialog,
        { open: false, keepMounted: true },
        standIn
      )
      assert.deepInclude(scene.get(portal).props, { popoverOpen: false })
      assert.deepInclude(scene.get(popup).attrs, { "data-closed": "" })
      assert.strictEqual(scene.get(layer).attrs?.inert, "")
    }))

  it.effect("the other modes draw no layer, and a non-modal popup has no aria-modal", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(
        Dialog,
        { open: true, modal: "trap-focus" },
        standIn
      )
      scene.expectMount(tracked(scene)).mounted(
        tracked(scene),
        sent("ShowedPortal")
      )
      assert.deepInclude(scene.get(portal).attrs, { popover: "manual" })
      assert.strictEqual(scene.get(popup).attrs?.["aria-modal"], "true")
      assert.deepInclude(scene.get(portal).props, { popoverOpen: true })
      assert.isUndefined(scene.query(layer))
      scene.props({ open: true, modal: false, initialFocus: false })
      assert.isUndefined(scene.get(Locator.tag("input")).attrs?.autofocus)
      scene.expectMount(tracked(scene))
      assert.strictEqual(scene.get(portal).props?.popoverOpen, true)
      assert.isUndefined(scene.get(popup).attrs?.["aria-modal"])
    }))

  it.effect("a nested dialog can force a backdrop, and a parent ignores Escape", () =>
    Effect.gen(function*() {
      const scene = yield* Scene.make(Dialog, { open: true }, standIn)
      scene.expectMount(tracked(scene))
      scene.shared(Dialog, { open: true })
      assert.isTrue(partsOf(scene).nested)
      assert.isUndefined(scene.query(backdrop))
      scene.props({ open: true, nested: false })
      assert.isFalse(partsOf(scene).nested)
      assert.isDefined(scene.query(backdrop))
      scene.props({ open: true, forceRenderBackdrop: true })
      assert.isTrue(partsOf(scene).nested)
      assert.isDefined(scene.query(backdrop))
      // One dialog open inside this one, and one inside that.
      scene.collected([2, 0])
      assert.strictEqual(partsOf(scene).nestedDialogs, 2)
      scene.expectMount(tracked(scene)).mounted(
        tracked(scene),
        sent("PressedEscape")
      )
      assert.deepStrictEqual(scene.current.emitted, [])
    }))
})

// Two dialogs, one in the other's popup, open from the start.
const NestedMessage = UiSchema.TaggedEnum({ RequestedCloseInner: {} })
const Nested = Html.component({
  name: "Nested",
  model: Schema.Struct({ inner: Schema.Boolean }),
  message: NestedMessage
}).make({
  init: () => ({ inner: true }),
  update: {
    RequestedCloseInner: ($) => ({ ...$.model, inner: false })
  },
  view: (h, model) =>
    Dialog(h, {
      key: "outer",
      props: { open: true },
      view: (outerDialog) =>
        h.div(
          outerDialog.portal(h.div)?.children(
            outerDialog.backdrop(h.div.class("outer-backdrop")),
            outerDialog.popup(h.div.class("outer")).children(
              Dialog(h, {
                key: "inner",
                props: { open: model.inner },
                onEmit: {
                  RequestedOpen: () => undefined,
                  RequestedClose: () => NestedMessage.RequestedCloseInner(),
                  Settled: () => undefined
                },
                view: (innerDialog) =>
                  h.div(
                    innerDialog.trigger(h.button).children("Confirm"),
                    innerDialog.portal(h.div)?.children(
                      innerDialog.backdrop(h.div.class("inner-backdrop")),
                      innerDialog.popup(h.div.class("inner")).children(
                        innerDialog.close(h.button).children("Keep")
                      )
                    )
                  )
              })
            )
          )
        )
    })
})

describe("nested dialogs", () => {
  it.effect("the outer dialog counts the open one inside it, which finds it by itself", () =>
    Effect.gen(function*() {
      const root = yield* TestHost.mount(Nested, {})
      yield* TestHost.settle
      const outer = root.get(Locator.attr("class", "outer"))
      assert.deepInclude(outer.attrs, {
        "data-nested-dialog-open": "",
        style: "--nested-dialogs:1"
      })
      assert.isUndefined(outer.attrs?.["data-nested"])
      assert.strictEqual(
        root.get(Locator.attr("class", "inner")).attrs?.["data-nested"],
        ""
      )
      assert.isDefined(root.query(Locator.attr("class", "outer-backdrop")))
      assert.isUndefined(root.query(Locator.attr("class", "inner-backdrop")))
      Locator.fire(root.get(Locator.text("Keep", { exact: true })), "click")
      yield* TestHost.settle
      assert.isUndefined(root.query(Locator.attr("class", "inner")))
      assert.isUndefined(
        root.get(Locator.attr("class", "outer")).attrs
          ?.["data-nested-dialog-open"]
      )
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())))

  it.effect("a dialog drawn beside another dialog's popup is not nested and keeps its backdrop", () =>
    Effect.gen(function*() {
      for (const outerOpen of [false, true]) {
        const Page = Html.component({
          name: "SiblingDialogPage",
          model: Schema.Null,
          message: Schema.Never
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            Dialog(h, {
              key: "outer",
              props: { open: outerOpen },
              view: (outerDialog) =>
                h.div(
                  outerDialog.trigger(h.button).children("Menu"),
                  outerDialog.portal(h.div)?.children(
                    outerDialog.popup(h.div.class("outer")).children("Outer")
                  ),
                  h.main(
                    Dialog(h, {
                      key: "sibling",
                      props: { open: true },
                      view: (siblingDialog) =>
                        h.div(
                          siblingDialog.portal(h.div)?.children(
                            siblingDialog.backdrop(h.div.class("sibling-backdrop")),
                            siblingDialog.viewport(h.div.class("sibling-viewport")).children(
                              siblingDialog.popup(h.div.class("sibling")).children("Sibling")
                            )
                          )
                        )
                    })
                  )
                )
            })
        })
        const root = yield* TestHost.mount(Page, {})
        yield* TestHost.settle
        assert.isUndefined(
          root.get(Locator.attr("class", "sibling-viewport")).attrs?.["data-nested"]
        )
        assert.isUndefined(
          root.get(Locator.attr("class", "sibling")).attrs?.["data-nested"]
        )
        assert.isDefined(root.query(Locator.attr("class", "sibling-backdrop")))
        if (outerOpen) {
          const outer = root.get(Locator.attr("class", "outer"))
          assert.isUndefined(outer.attrs?.["data-nested-dialog-open"])
          assert.strictEqual(outer.attrs?.style, "--nested-dialogs:0")
        }
        const { html } = yield* HtmlServer.renderToHtml(Page, {}, { budget: 0 })
        assert.notInclude(html, "data-nested")
        assert.include(html, "class=\"sibling-backdrop\"")
      }
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())))

  it.effect("scopes ancestor lookup and open-descendant reports to the enclosing popup subtree", () =>
    Effect.gen(function*() {
      for (const middleOpen of [false, true]) {
        const Page = Html.component({
          name: "PopupSubtreePage",
          model: Schema.Null,
          message: Schema.Never
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            Dialog(h, {
              key: "outer",
              props: { open: true },
              view: (outerDialog) =>
                h.div(
                  outerDialog.portal(h.div)?.children(
                    outerDialog.popup(h.div.class("outer")).children(
                      Dialog(h, {
                        key: "middle",
                        props: { open: middleOpen },
                        view: (middleDialog) =>
                          h.div(
                            middleDialog.portal(h.div)?.children(
                              middleDialog.popup(h.div.class("middle")).children("Middle")
                            ),
                            Dialog(h, {
                              key: "beside-middle",
                              props: { open: true },
                              view: (innerDialog) =>
                                h.div(
                                  innerDialog.portal(h.div)?.children(
                                    innerDialog.backdrop(h.div.class("beside-middle-backdrop")),
                                    innerDialog.popup(h.div.class("beside-middle")).children("Inner")
                                  )
                                )
                            })
                          )
                      }),
                      PreviewCard(h, {
                        key: "card",
                        props: { open: true },
                        view: (card) =>
                          h.div(
                            card.portal(h.div)?.children(
                              card.popup(h.div).children(
                                Dialog(h, {
                                  key: "portaled",
                                  props: { open: true },
                                  view: (portaledDialog) =>
                                    h.div(
                                      portaledDialog.portal(h.div)?.children(
                                        portaledDialog.backdrop(h.div.class("portaled-backdrop")),
                                        portaledDialog.popup(h.div.class("portaled")).children("Portaled")
                                      )
                                    )
                                })
                              )
                            )
                          )
                      }),
                      Dialog(h, {
                        key: "opt-out",
                        props: { open: true, nested: false },
                        view: (optOutDialog) =>
                          h.div(
                            optOutDialog.portal(h.div)?.children(
                              optOutDialog.backdrop(h.div.class("opt-out-backdrop")),
                              optOutDialog.popup(h.div.class("opt-out")).children("OptOut")
                            )
                          )
                      })
                    )
                  )
                )
            })
        })
        const root = yield* TestHost.mount(Page, {})
        yield* TestHost.settle
        assert.strictEqual(root.get(Locator.attr("class", "beside-middle")).attrs?.["data-nested"], "")
        assert.isUndefined(root.query(Locator.attr("class", "beside-middle-backdrop")))
        assert.strictEqual(root.get(Locator.attr("class", "portaled")).attrs?.["data-nested"], "")
        assert.isUndefined(root.query(Locator.attr("class", "portaled-backdrop")))
        assert.isUndefined(root.get(Locator.attr("class", "opt-out")).attrs?.["data-nested"])
        assert.isDefined(root.query(Locator.attr("class", "opt-out-backdrop")))
        const expectedOuter = middleOpen ? 3 : 2
        assert.deepInclude(root.get(Locator.attr("class", "outer")).attrs, {
          "data-nested-dialog-open": "",
          style: `--nested-dialogs:${expectedOuter}`
        })
        if (middleOpen) {
          const middle = root.get(Locator.attr("class", "middle"))
          assert.isUndefined(middle.attrs?.["data-nested-dialog-open"])
          assert.strictEqual(middle.attrs?.style, "--nested-dialogs:0")
        }
      }
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())))

  it.effect("prefers the innermost enclosing popup over component definition order", () =>
    Effect.gen(function*() {
      const Page = Html.component({
        name: "ReversedPopupOrder",
        model: Schema.Null,
        message: Schema.Never
      }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) =>
          Dialog(h, {
            key: "a",
            props: { open: true },
            view: (a) =>
              Dialog(h, {
                key: "b",
                props: { open: true },
                view: (b) =>
                  h.div(
                    b.portal(h.div)?.children(
                      b.popup(h.div.class("popup-b")).children(
                        a.portal(h.div)?.children(
                          a.popup(h.div.class("popup-a")).children(
                            Dialog(h, {
                              key: "child",
                              props: { open: true },
                              view: (child) =>
                                h.div(
                                  child.portal(h.div)?.children(
                                    child.backdrop(h.div.class("child-backdrop")),
                                    child.popup(h.div.class("popup-child")).children("Child")
                                  )
                                )
                            })
                          )
                        )
                      )
                    )
                  )
              })
          })
      })
      const root = yield* TestHost.mount(Page, {})
      yield* TestHost.settle
      assert.strictEqual(root.get(Locator.attr("class", "popup-child")).attrs?.["data-nested"], "")
      assert.isUndefined(root.query(Locator.attr("class", "child-backdrop")))
      assert.deepInclude(root.get(Locator.attr("class", "popup-a")).attrs, {
        "data-nested-dialog-open": "",
        style: "--nested-dialogs:1"
      })
      assert.isUndefined(root.get(Locator.attr("class", "popup-b")).attrs?.["data-nested-dialog-open"])
      assert.strictEqual(root.get(Locator.attr("class", "popup-b")).attrs?.style, "--nested-dialogs:0")
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())))

  it.effect("propagates popup scope changes to bound children, including ones placed later", () =>
    Effect.gen(function*() {
      const Panel = Html.component({
        name: "BoundDialogPanel",
        model: Schema.Null,
        message: Schema.Never
      }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) =>
          Dialog(h, {
            key: "panel-dialog",
            props: { open: true },
            view: (dialog) =>
              h.div(
                dialog.portal(h.div)?.children(
                  dialog.backdrop(h.div.class("panel-backdrop")),
                  dialog.popup(h.div.class("panel-popup")).children("Panel")
                )
              )
          })
      })
      const Host = Html.component({
        name: "BoundDialogHost",
        props: Schema.Struct({ placed: Schema.Boolean }),
        model: Schema.Null,
        message: Schema.Never,
        children: () => ({ panel: Component.child(Panel, {}) })
      }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) => h.div(h.props.placed ? h.children.panel() : null)
      })
      const Page = Html.component({
        name: "BoundDialogPage",
        props: Schema.Struct({ inPopup: Schema.Boolean, placed: Schema.Boolean }),
        model: Schema.Null,
        message: Schema.Never
      }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) =>
          Dialog(h, {
            key: "outer",
            props: { open: true },
            view: (outer) => {
              const box = h.div.class("wrapper").children(Host(h, { props: { placed: h.props.placed } }))
              return h.div(
                outer.portal(h.div)?.children(
                  h.props.inPopup ? outer.popup(box) : box
                )
              )
            }
          })
      })
      const root = yield* TestHost.mount(Page, { inPopup: false, placed: false })
      yield* TestHost.settle
      // Toggle into popup while bound panel is unplaced, then place it later.
      root.setProps({ inPopup: true, placed: false })
      yield* TestHost.settle
      root.setProps({ inPopup: true, placed: true })
      yield* TestHost.settle
      assert.strictEqual(root.get(Locator.attr("class", "panel-popup")).attrs?.["data-nested"], "")
      assert.isUndefined(root.query(Locator.attr("class", "panel-backdrop")))
      assert.strictEqual(root.get(Locator.attr("class", "wrapper")).attrs?.style, "--nested-dialogs:1")
      // Toggle out of popup while placed: bound panel loses nested state and regains backdrop.
      root.setProps({ inPopup: false, placed: true })
      yield* TestHost.settle
      assert.isUndefined(root.get(Locator.attr("class", "panel-popup")).attrs?.["data-nested"])
      assert.isDefined(root.query(Locator.attr("class", "panel-backdrop")))
      // Toggle back into popup while placed.
      root.setProps({ inPopup: true, placed: true })
      yield* TestHost.settle
      assert.strictEqual(root.get(Locator.attr("class", "panel-popup")).attrs?.["data-nested"], "")
      assert.isUndefined(root.query(Locator.attr("class", "panel-backdrop")))
      assert.strictEqual(root.get(Locator.attr("class", "wrapper")).attrs?.style, "--nested-dialogs:1")
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())))
})

const h = View.makeHelper<string, {}, Html.Elements>({}, Html)

describe("DialogTrigger", () => {
  it("draws a trigger for a dialog drawn elsewhere, and its attributes win", () => {
    const closed = View.build(
      DialogTrigger(h, {
        element: h.button.attrs({
          "aria-expanded": "true",
          "data-popup-open": ""
        }),
        props: { open: false },
        onPress: "open"
      }),
      []
    ) as View.Element<string>
    assert.deepInclude(closed.attrs, {
      "aria-haspopup": "dialog",
      "aria-expanded": "false"
    })
    assert.isUndefined(closed.attrs["data-popup-open"])
    assert.strictEqual(closed.handlers.click, "open")
    assert.isUndefined(closed.attrs["aria-controls"])
    const open = View.build(
      DialogTrigger(h, { props: { open: true } }),
      []
    ) as View.Element<string>
    assert.deepInclude(open.attrs, {
      "aria-expanded": "true",
      "data-popup-open": ""
    })
    assert.isUndefined(open.attrs["aria-controls"])
  })

  it("an anonymous detached keyboard press has no trigger id", () => {
    const anonymous = View.build(
      DialogTrigger(h, {
        props: { open: false },
        onPress: ({ triggerId, method }) => `${triggerId} ${method}`
      }),
      []
    ) as View.Element<string>
    assert.strictEqual(
      (anonymous.handlers.click as (payload: object) => string)({
        pointerType: ""
      }),
      "null keyboard"
    )
  })

  it("rejects a click handler of the caller's own only with onPress", () => {
    const own = h.button.on("click", "mine")
    const clash = /DialogTrigger: the element already handles click/
    for (const open of [false, true]) {
      const props = { open }
      assert.throws(
        () =>
          View.build(
            DialogTrigger(h, { props, element: own, onPress: "open" }),
            []
          ),
        clash
      )
      assert.throws(
        () =>
          View.build(
            DialogTrigger(h, { props, onPress: "open" }).on("click", "mine"),
            []
          ),
        clash
      )
      assert.strictEqual(
        View.build(DialogTrigger(h, { props, element: own }), []).handlers
          .click,
        "mine"
      )
      assert.strictEqual(
        View.build(DialogTrigger(h, { props }).on("click", "mine"), []).handlers
          .click,
        "mine"
      )
    }
  })
})
