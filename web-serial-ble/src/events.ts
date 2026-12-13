/*
 * A small EventTarget base that also honours `onconnect` / `ondisconnect` handler properties, the way
 * the real Web Serial objects do.
 */

/** The `disconnect` / `connect` event a `Serial` instance dispatches; `port` is the port it concerns. */
export class SerialPortEvent extends Event {
  readonly port: SerialPort

  constructor(type: string, port: SerialPort) {
    super(type)
    this.port = port
  }
}

export class SerialEventTarget extends EventTarget {
  onconnect: ((ev: Event) => void) | null = null
  ondisconnect: ((ev: Event) => void) | null = null
  #bubble: ((event: Event) => void) | null = null

  /**
   * Route every event this target emits to `handler` after its own listeners ran, the way a port's events
   * bubble to the `Serial` that created it. Internal: `Serial` wires this up.
   * @param handler Receives every emitted event; `null` detaches.
   */
  bubbleTo(handler: ((event: Event) => void) | null): void {
    this.#bubble = handler
  }

  /**
   * Dispatch `event` to the `on<type>` handler, then the listeners, then the bubble target.
   * @param event The event to dispatch.
   */
  protected emit(event: Event): void {
    const handler = event.type === 'connect' ? this.onconnect : event.type === 'disconnect' ? this.ondisconnect : null
    if (typeof handler === 'function') {
      try {
        handler.call(this, event)
      } catch (error) {
        reportError(error)
      }
    }
    this.dispatchEvent(event)
    this.#bubble?.(event)
  }
}

function reportError(error: unknown): void {
  // Handlers must not break the dispatcher; surface the failure asynchronously like the browser does.
  queueMicrotask(() => {
    throw error
  })
}
