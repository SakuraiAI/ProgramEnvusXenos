// Use the same price lists as the workshop and tuning pages.
import workshop from '../workshop-prices.json' with {type:'json'}
import tuning from '../tuning-prices.json' with {type:'json'}

export const catalog = [workshop, tuning]
