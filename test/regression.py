# A small linear regression. pytorch.spec.ts compares what it learns on a
# server with what the same code learns without Callie.
import torch
from torch import nn

x = torch.linspace(0, 1, 50).unsqueeze(1)
y = 3 * x + 0.5

model = nn.Linear(1, 1)
with torch.no_grad():
    model.weight.fill_(0.1)
    model.bias.fill_(0.0)

optimizer = torch.optim.SGD(model.parameters(), lr=0.5)
for step in range(200):
    optimizer.zero_grad()
    loss = nn.functional.mse_loss(model(x), y)
    loss.backward()
    optimizer.step()
    if step % 50 == 0:
        print(loss.item())

print(model.weight.item(), model.bias.item(), loss.item())
