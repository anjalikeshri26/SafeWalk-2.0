#!/bin/sh
# Compiles the pure-Java logic (no Android SDK needed) and runs its tests. Needs a JDK (javac).
set -e; cd "$(dirname "$0")"; rm -rf out; mkdir out; javac -d out java/com/safewalk/app/DeviationMonitor.java java/com/safewalk/app/Codeword.java java/com/safewalk/app/SosMessage.java test/NativeLogicTest.java; java -cp out NativeLogicTest
