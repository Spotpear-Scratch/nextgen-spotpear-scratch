// Components (CodalComponent, the DAL's MicroBitComponent): every component of a module from one timer event.
#include "stubs.h"

struct Dal : MicroBitComponent {
    void systemTick() { printf("Dal::systemTick\n"); }
};
struct Codal : CodalComponent {
    void idleCallback() { printf("Codal::idleCallback\n"); }
    void idleTick() { printf("not called: CODAL calls idleCallback\n"); }
};

static void bus() { listener_call(listener_handler, listener_arg, SPCODAL_ID_COMPONENT_TICK, 0, 0); }

int main() {
    Dal dal;
    Codal codal;
    printf("add=%d\n", system_timer_add_component(&dal));
    printf("add=%d\n", fiber_add_idle_component(&codal));
    bus();
    printf("status=%x %x\n", dal.status, codal.status);
    system_timer_remove_component(&dal);
    bus();
    fiber_remove_idle_component(&codal);
    printf("removed\n");
}
