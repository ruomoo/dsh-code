<?php
// PHP sample.
function greet(string $name): string {
    return "hello, {$name}";
}

echo greet('world') . PHP_EOL;
