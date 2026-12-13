# Fake `vfs` (installed through sys.modules by the boot tests: the builtin vfs is not extensible).
mounted = []  # (fs, path)
mkfs_calls = []

fail_mount = set()  # block devices (by repr) whose mount should raise OSError once


class VfsLfs2:
    def __init__(self, bdev, **kw):
        key = repr(bdev)
        if key in fail_mount:
            fail_mount.discard(key)
            raise OSError(19)
        self.bdev = bdev

    @staticmethod
    def mkfs(bdev, **kw):
        mkfs_calls.append(("lfs2", repr(bdev)))

    def __repr__(self):
        return "VfsLfs2(%r)" % (self.bdev,)


class VfsFat:
    def __init__(self, bdev):
        self.bdev = bdev

    def __repr__(self):
        return "VfsFat(%r)" % (self.bdev,)

    @staticmethod
    def mkfs(bdev):
        mkfs_calls.append(("fat", repr(bdev)))


def mount(fs, path, readonly=False):
    key = repr(fs)
    if key in fail_mount:
        fail_mount.discard(key)
        raise OSError(19)
    mounted.append((repr(fs), path))


def umount(path):
    pass
