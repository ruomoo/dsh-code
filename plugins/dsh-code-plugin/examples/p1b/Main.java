// Java outline sample: class, methods, field, interface, enum, record.
package example;

public class Main {
  private static final String NAME = "demo";

  public static void main(String[] args) {
    System.out.println(NAME);
  }
}

interface Greeter {
  String greet(String name);
}

enum Mode {
  FAST,
  SLOW,
}

record Point(int x, int y) {}
