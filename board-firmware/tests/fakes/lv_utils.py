# Fake lv_utils: an event loop that never runs.
class event_loop:
    _running = False
    _instance = None

    def __init__(self, freq=25, **kw):
        event_loop._running = True
        event_loop._instance = self
        self.freq = freq
        self.passes = []
        self.task_handler_ref = self.task_handler

    def task_handler(self, arg):
        self.passes.append(arg)
        if arg == "boom":
            raise KeyboardInterrupt()

    @staticmethod
    def current_instance():
        return event_loop._instance

    def disable(self):
        self.passes.append("disabled")

    @staticmethod
    def is_running():
        return event_loop._running

    def deinit(self):
        event_loop._running = False
        event_loop._instance = None
