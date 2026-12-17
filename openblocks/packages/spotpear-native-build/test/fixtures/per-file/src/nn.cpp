// The header's include guard, as pxt-neural-network's NNUtils.cpp has it: in one translation unit with
// a file that included nn.h first, this whole file would vanish.
#ifndef NN_H
#define NN_H
int relu(int x) { return x > 0 ? x : 0; }
#endif
