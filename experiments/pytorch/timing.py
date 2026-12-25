"""Times three things in PyTorch on one thread, in milliseconds.

Run it with regular PyTorch, then paste it into the experiment's block.
"""

import time

import torch
from torch import nn

torch.set_num_threads(1)
torch.manual_seed(0)


def middle(work, times=25):
    """The middle time of many, after one that doesn't count."""
    work()
    found = []
    for _ in range(times):
        start = time.perf_counter()
        work()
        found.append(time.perf_counter() - start)
    return sorted(found)[times // 2] * 1000


left, right = torch.rand(512, 512), torch.rand(512, 512)

network = nn.Sequential(nn.Linear(64, 128), nn.ReLU(), nn.Linear(128, 10))
optimizer = torch.optim.SGD(network.parameters(), lr=0.01)
batch, labels = torch.rand(64, 64), torch.randint(0, 10, (64,))


def train():
    optimizer.zero_grad()
    nn.functional.cross_entropy(network(batch), labels).backward()
    optimizer.step()


convolution = nn.Conv2d(3, 16, 3)
images = torch.rand(8, 3, 64, 64)

print(torch.__version__)
print(f"Two 512 x 512 matrices: {middle(lambda: left @ right):.2f}")
print(f"One training step: {middle(train):.2f}")
print(f"A convolution: {middle(lambda: convolution(images)):.2f}")
