/** TSX outline sample: type, component function, class component, hook. */
import { useState } from 'react'

type Props = {
  name: string
  count: number
}

export function Greeting({ name, count }: Props) {
  return (
    <section data-count={count}>
      <h1>Hello {name}</h1>
    </section>
  )
}

export class Counter extends React.Component<Props> {
  state = { value: 0 }

  increment(): void {
    this.setState({ value: this.state.value + 1 })
  }

  render() {
    return <button onClick={() => this.increment()}>{this.state.value}</button>
  }
}

export function useCounter(initial: number) {
  const [value, setValue] = useState(initial)
  return { value, setValue }
}
