import { Link } from 'react-router-dom';
import { LuHouse } from 'react-icons/lu';
import { buttonClasses } from '@workspace/components/Button';

export function BackToHomeLink() {
    return (
        <Link
            to="/"
            className={buttonClasses('muted', 'md', 'inline-flex shrink-0 items-center gap-2 whitespace-nowrap')}
        >
            <LuHouse size={16} aria-hidden="true" />
            Back to Home
        </Link>
    );
}
