import { Link } from 'react-router-dom';
import { buttonClasses } from '@workspace/components/Button';

export function BackToHomeLink() {
    return (
        <Link to="/" className={buttonClasses('muted', 'md', 'inline-flex shrink-0 items-center whitespace-nowrap')}>
            Back to Home
        </Link>
    );
}
